const base='http://127.0.0.1:9223'; const fs=require('fs');
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
async function main(){
 const targets=await (await fetch(base+'/json')).json();
 const page=targets.find(t=>t.type==='page'&&t.url.includes('localhost:3001/m1'));
 const ws=new WebSocket(page.webSocketDebuggerUrl); let id=0; const pending=new Map();
 ws.onmessage=ev=>{const m=JSON.parse(ev.data); if(m.id&&pending.has(m.id)){pending.get(m.id)(m);pending.delete(m.id);}};
 await new Promise((res,rej)=>{ws.onopen=res;ws.onerror=rej;});
 const send=(method,params={})=>new Promise(resolve=>{const mid=++id;pending.set(mid,resolve);ws.send(JSON.stringify({id:mid,method,params}));});
 const evalJs=async expression=>{const r=await send('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});return r.result?.result?.value;};
 const shot=async name=>{const s=await send('Page.captureScreenshot',{format:'png'});if(s.result?.data)fs.writeFileSync(name,Buffer.from(s.result.data,'base64'));};
 await send('Runtime.enable'); await send('Page.enable'); await send('Emulation.setDeviceMetricsOverride',{width:1366,height:1000,deviceScaleFactor:1,mobile:false});
 console.log('sections', await evalJs(`({gapsHidden:document.getElementById('gaps-section').hidden, gapsText:document.getElementById('formal-gaps').innerText.slice(0,900), e3Hidden:document.getElementById('e3-section').hidden, topicsHidden:document.getElementById('topics-section').hidden, topicsText:document.getElementById('topics').innerText.slice(0,700)})`));
 await evalJs(`document.getElementById('gaps-section').scrollIntoView({block:'start'}); 'g'`); await sleep(300); await shot('m1-ui-gaps.png');
 await evalJs(`document.getElementById('topics-section').scrollIntoView({block:'start'}); 't'`); await sleep(300); await shot('m1-ui-topics.png');
 ws.close();
}
main().catch(e=>{console.error(e);process.exit(1);});
