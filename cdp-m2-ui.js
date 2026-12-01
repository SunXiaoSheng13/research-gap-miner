const base='http://127.0.0.1:9224'; const fs=require('fs');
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
 console.log('selected', await evalJs(`({files:document.getElementById('file-input').files.length,startDisabled:document.getElementById('start-btn').disabled,list:document.getElementById('file-list').innerText.slice(0,200)})`));
 await evalJs(`document.getElementById('start-btn').click(); 'started'`);
 for(let i=0;i<90;i++){await sleep(2000); const st=await evalJs(`({step2:!document.getElementById('step-panel-2').hidden,err:document.getElementById('analysis-error').hidden?null:document.getElementById('analysis-error').innerText,status:document.getElementById('status-detail').innerText})`); if(i%5===0)console.log('poll',i,JSON.stringify(st)); if(st&&st.step2)break; if(st&&st.err)break;}
 console.log('step2', await evalJs(`({visible:!document.getElementById('step-panel-2').hidden,docsCount:document.getElementById('docs-count').innerText,docsPage:document.getElementById('docs-page-info').innerText,summary:document.getElementById('docs-summary').innerText.slice(0,300),cards:document.querySelectorAll('#docs-list .doc-card').length})`));
 await shot('m2-step2.png');
 await evalJs(`document.querySelector('[data-step="3"]').click(); 's3'`); await sleep(300);
 console.log('step3', await evalJs(`({visible:!document.getElementById('step-panel-3').hidden,formal:document.getElementById('formal-count').innerText,e3:document.getElementById('e3-count').innerText,gapsCount:document.getElementById('gaps-count').innerText,gapsPage:document.getElementById('gaps-page-info').innerText,gapCards:document.querySelectorAll('#gaps-list .gap-card').length,evidenceBtns:document.querySelectorAll('#gaps-list [data-evidence-id]').length})`));
 await shot('m2-step3.png');
 const ev=await evalJs(`(() => { const b=document.querySelector('#gaps-list [data-evidence-id]'); if(!b) return null; b.click(); return {title:document.getElementById('drawer-title').innerText, body:document.getElementById('drawer-body').innerText.slice(0,300), hidden:document.getElementById('drawer-backdrop').hidden}; })()`);
 console.log('drawer', ev); await sleep(300); await shot('m2-drawer.png');
 await evalJs(`document.getElementById('drawer-close').click(); document.querySelector('[data-step="4"]').click(); 's4'`); await sleep(300);
 console.log('step4', await evalJs(`({visible:!document.getElementById('step-panel-4').hidden,topicsCount:document.getElementById('topics-count').innerText,topicsPage:document.getElementById('topics-page-info').innerText,topicCards:document.querySelectorAll('#topics-list .topic-card').length,evidenceBtns:document.querySelectorAll('#topics-list [data-evidence-id]').length})`));
 await shot('m2-step4.png');
 await evalJs(`document.querySelector('[data-step="5"]').click(); 's5'`); await sleep(200);
 console.log('step5', await evalJs(`({visible:!document.getElementById('step-panel-5').hidden,text:document.getElementById('step-panel-5').innerText.slice(0,300)})`));
 await evalJs(`document.querySelector('[data-step="6"]').click(); 's6'`); await sleep(200);
 console.log('step6', await evalJs(`({visible:!document.getElementById('step-panel-6').hidden,text:document.getElementById('step-panel-6').innerText.slice(0,300)})`));
 await shot('m2-step6.png');
 ws.close();
}
main().catch(e=>{console.error(e);process.exit(1);});
