const base = 'http://127.0.0.1:9223';
const fs = require('fs');
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function main() {
  const targets = await (await fetch(base + '/json')).json();
  const page = targets.find(t => t.type === 'page' && t.url.includes('localhost:3001/m1'));
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  let id = 0; const pending = new Map();
  ws.onmessage = (ev) => { const m = JSON.parse(ev.data); if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); } };
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
  const send = (method, params = {}) => new Promise(resolve => { const mid = ++id; pending.set(mid, resolve); ws.send(JSON.stringify({ id: mid, method, params })); });
  const evalJs = async (expression) => {
    const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    return r.result?.exceptionDetails ? { error: r.result.exceptionDetails.text, detail: r.result.exceptionDetails.exception?.description } : r.result?.result?.value;
  };
  const shot = async (name) => { const s = await send('Page.captureScreenshot', { format: 'png' }); if (s.result?.data) fs.writeFileSync(name, Buffer.from(s.result.data, 'base64')); };
  await send('Page.enable'); await send('Runtime.enable'); await send('DOM.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: 1366, height: 1000, deviceScaleFactor: 1, mobile: false });
  await sleep(800);
  const doc = await send('DOM.getDocument', { depth: 1 });
  const q = await send('DOM.querySelector', { nodeId: doc.result.root.nodeId, selector: '#files' });
  const good = 'C:\\Users\\hegua\\Desktop\\AI就业文献PDF\\B2_廖婉晴等_大语言模型对劳动力需求的影响.pdf';
  await send('DOM.setFileInputFiles', { nodeId: q.result.nodeId, files: [good] });
  await sleep(300);
  console.log('selected', await evalJs(`({files:document.getElementById('files').files.length, startDisabled:document.getElementById('start').disabled, progress:document.getElementById('progress-text').textContent})`));
  await evalJs(`document.getElementById('analyze-form').requestSubmit(); 'submitted'`);
  for (let i = 0; i < 90; i++) {
    await sleep(2000);
    const st = await evalJs(`({summaryHidden:document.getElementById('summary-section').hidden, error:document.getElementById('error-box').hidden?null:document.getElementById('error-box').textContent, progress:document.getElementById('progress-text').textContent, startDisabled:document.getElementById('start').disabled})`);
    if (i % 5 === 0) console.log('poll', i, JSON.stringify(st));
    if (st && st.summaryHidden === false) break;
    if (st && st.error) break;
  }
  console.log('success', await evalJs(`({summaryHidden:document.getElementById('summary-section').hidden, summaryText:document.getElementById('summary-section').innerText.slice(0,500), job:document.getElementById('job-line').textContent, warnings:document.getElementById('warning-list').innerText, documents:document.querySelectorAll('#documents .doc').length, cards:document.querySelectorAll('#cards .card').length, gaps:document.querySelectorAll('#formal-gaps .gap').length, topics:document.querySelectorAll('#topics .card').length, e3Hidden:document.getElementById('e3-section').hidden, errorHidden:document.getElementById('error-box').hidden, startDisabled:document.getElementById('start').disabled})`));
  await shot('m1-ui-success.png');
  await evalJs(`document.getElementById('clear').click(); 'cleared'`);
  await sleep(200);
  const bad = process.env.TEMP + '\\gapdesk-bad.pdf';
  const doc2 = await send('DOM.getDocument', { depth: 1 });
  const q2 = await send('DOM.querySelector', { nodeId: doc2.result.root.nodeId, selector: '#files' });
  await send('DOM.setFileInputFiles', { nodeId: q2.result.nodeId, files: [bad] });
  await sleep(300);
  await evalJs(`document.getElementById('analyze-form').requestSubmit(); 'submittedBad'`);
  await sleep(4000);
  console.log('failure', await evalJs(`({summaryHidden:document.getElementById('summary-section').hidden, errorHidden:document.getElementById('error-box').hidden, error:document.getElementById('error-box').textContent, startDisabled:document.getElementById('start').disabled, progress:document.getElementById('progress-text').textContent})`));
  await shot('m1-ui-failure.png');
  ws.close();
}
main().catch(e => { console.error(e); process.exit(1); });
