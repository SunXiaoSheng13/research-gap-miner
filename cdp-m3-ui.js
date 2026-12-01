const base='http://127.0.0.1:9225'; const fs=require('fs');
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
async function main(){
 const targets=await (await fetch(base+'/json')).json();
 const page=targets.find(t=>t.type==='page'&&t.url.includes('localhost:3001/app'));
 const ws=new WebSocket(page.webSocketDebuggerUrl); let id=0; const pending=new Map();
 ws.onmessage=ev=>{const m=JSON.parse(ev.data); if(m.id&&pending.has(m.id)){pending.get(m.id)(m);pending.delete(m.id);}};
 await new Promise((res,rej)=>{ws.onopen=res;ws.onerror=rej;});
 const send=(method,params={})=>new Promise(resolve=>{const mid=++id;pending.set(mid,resolve);ws.send(JSON.stringify({id:mid,method,params}));});
 const evalJs=async expression=>{const r=await send('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});return r.result?.exceptionDetails?{error:r.result.exceptionDetails.text,detail:r.result.exceptionDetails.exception?.description}:r.result?.result?.value;};
 const shot=async name=>{const s=await send('Page.captureScreenshot',{format:'png'});if(s.result?.data)fs.writeFileSync(name,Buffer.from(s.result.data,'base64'));};
 await send('Runtime.enable'); await send('Page.enable'); await send('DOM.enable'); await send('Emulation.setDeviceMetricsOverride',{width:1366,height:1000,deviceScaleFactor:1,mobile:false});
 await sleep(800);
 const doc=await send('DOM.getDocument',{depth:1}); const q=await send('DOM.querySelector',{nodeId:doc.result.root.nodeId,selector:'#file-input'});
 const dir='C:\\Users\\hegua\\Desktop\\AI就业文献PDF\\';
 const files=[dir+'B2_廖婉晴等_大语言模型对劳动力需求的影响.pdf',dir+'W07_AcemogluRestrepo_The_Wrong_Kind_of_AI_NBER25682_2019.pdf',dir+'N26_人工智能、技能剥离与企业收入差距_2026.pdf'];
 await send('DOM.setFileInputFiles',{nodeId:q.result.nodeId,files}); await sleep(400);
 console.log('selected', await evalJs(`({files:document.querySelectorAll('#file-list li').length,startDisabled:document.getElementById('start-btn').disabled,text:document.getElementById('file-list').innerText.slice(0,200)})`));
 await evalJs(`document.getElementById('start-btn').click(); 'started'`);
 let jobId=null;
 for(let i=0;i<80;i++){await sleep(3000); const st=await evalJs(`({step2:!document.getElementById('step-panel-2').hidden,err:document.getElementById('analysis-error').hidden?null:document.getElementById('analysis-error').innerText,status:document.getElementById('status-detail').innerText,top:document.getElementById('top-job').innerText,storage:localStorage.getItem('m3.currentJobId')})`); if(i%3===0)console.log('poll',i,JSON.stringify(st)); if(st&&st.storage)jobId=st.storage; if(st&&st.step2)break; if(st&&st.err)break;}
 console.log('after', await evalJs(`({step2:!document.getElementById('step-panel-2').hidden,err:document.getElementById('analysis-error').hidden?null:document.getElementById('analysis-error').innerText,top:document.getElementById('top-job').innerText,storage:localStorage.getItem('m3.currentJobId'),docs:document.getElementById('docs-count').innerText,summary:document.getElementById('docs-summary').innerText.slice(0,250),cards:document.querySelectorAll('#docs-list .doc-card').length})`));
 await shot('m3-ui-after.png');
 await send('Page.reload',{ignoreCache:true}); await sleep(5000);
 console.log('reloaded', await evalJs(`({step2:!document.getElementById('step-panel-2').hidden,err:document.getElementById('analysis-error').hidden?null:document.getElementById('analysis-error').innerText,top:document.getElementById('top-job').innerText,storage:localStorage.getItem('m3.currentJobId'),docs:document.getElementById('docs-count').innerText,summary:document.getElementById('docs-summary').innerText.slice(0,250),cards:document.querySelectorAll('#docs-list .doc-card').length})`));
 await shot('m3-ui-reloaded.png');
 ws.close();
}
main().catch(e=>{console.error(e);process.exit(1);});
