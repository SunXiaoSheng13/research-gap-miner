const base='http://127.0.0.1:9223'; const fs=require('fs');
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
async function main(){
 const targets=await (await fetch(base+'/json')).json();
 const page=targets.find(t=>t.type==='page'&&t.url.includes('localhost:3001/m1'));
 const ws=new WebSocket(page.webSocketDebuggerUrl); let id=0; const pending=new Map();
 ws.onmessage=ev=>{const m=JSON.parse(ev.data); if(m.id&&pending.has(m.id)){pending.get(m.id)(m);pending.delete(m.id);}};
 await new Promise((res,rej)=>{ws.onopen=res;ws.onerror=rej;});
 const send=(method,params={})=>new Promise(resolve=>{const mid=++id;pending.set(mid,resolve);ws.send(JSON.stringify({id:mid,method,params}));});
 const evalJs=async expression=>{const r=await send('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});return r.result?.exceptionDetails?{error:r.result.exceptionDetails.text,detail:r.result.exceptionDetails.exception?.description}:r.result?.result?.value;};
 const shot=async name=>{const s=await send('Page.captureScreenshot',{format:'png'});if(s.result?.data)fs.writeFileSync(name,Buffer.from(s.result.data,'base64'));};
 await send('Runtime.enable'); await send('Page.enable'); await send('DOM.enable'); await send('Emulation.setDeviceMetricsOverride',{width:1366,height:1000,deviceScaleFactor:1,mobile:false});
 await evalJs(`document.getElementById('clear').click(); 'cleared'`); await sleep(200);
 const doc=await send('DOM.getDocument',{depth:1}); const q=await send('DOM.querySelector',{nodeId:doc.result.root.nodeId,selector:'#files'});
 const good='C:\\Users\\hegua\\Desktop\\AI就业文献PDF\\B2_廖婉晴等_大语言模型对劳动力需求的影响.pdf';
 await send('DOM.setFileInputFiles',{nodeId:q.result.nodeId,files:[good]}); await sleep(300);
 await evalJs(`document.getElementById('analyze-form').requestSubmit(); 'submitted'`);
 for(let i=0;i<90;i++){await sleep(2000); const st=await evalJs(`({s:document.getElementById('summary-section').hidden,e:document.getElementById('error-box').hidden?null:document.getElementById('error-box').textContent})`); if(i%5===0)console.log('poll',i,JSON.stringify(st)); if(st&&st.s===false)break; if(st&&st.e)break;}
 console.log('visibility', await evalJs(`({
  summary:document.getElementById('summary-section').hidden,
  documents:document.getElementById('documents-section').hidden,
  cards:document.getElementById('cards-section').hidden,
  gaps:document.getElementById('gaps-section').hidden,
  e3:document.getElementById('e3-section').hidden,
  topics:document.getElementById('topics-section').hidden,
  docRows:document.querySelectorAll('#documents .doc-row').length,
  cardCards:document.querySelectorAll('#cards .doc-card').length,
  gapCards:document.querySelectorAll('#formal-gaps .gap-card').length,
  e3Cards:document.querySelectorAll('#e3-list .gap-card').length,
  topicCards:document.querySelectorAll('#topics .topic-card').length,
  summaryText:document.getElementById('summary-section').innerText.slice(0,300),
  gapsText:document.getElementById('formal-gaps').innerText.slice(0,300),
  topicsText:document.getElementById('topics').innerText.slice(0,300)
})`));
 await shot('m1-ui-success2.png');
 await evalJs(`document.getElementById('gaps-section').scrollIntoView({block:'start'}); 'g'`); await sleep(300); await shot('m1-ui-gaps2.png');
 await evalJs(`document.getElementById('topics-section').scrollIntoView({block:'start'}); 't'`); await sleep(300); await shot('m1-ui-topics2.png');
 ws.close();
}
main().catch(e=>{console.error(e);process.exit(1);});
