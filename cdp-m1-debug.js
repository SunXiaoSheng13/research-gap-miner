const base='http://127.0.0.1:9223';
async function main(){
 const targets=await (await fetch(base+'/json')).json();
 const page=targets.find(t=>t.type==='page'&&t.url.includes('localhost:3001/m1'));
 const ws=new WebSocket(page.webSocketDebuggerUrl); let id=0; const pending=new Map();
 ws.onmessage=ev=>{const m=JSON.parse(ev.data); if(m.id&&pending.has(m.id)){pending.get(m.id)(m);pending.delete(m.id);}};
 await new Promise((res,rej)=>{ws.onopen=res;ws.onerror=rej;});
 const send=(method,params={})=>new Promise(resolve=>{const mid=++id;pending.set(mid,resolve);ws.send(JSON.stringify({id:mid,method,params}));});
 const evalJs=async expression=>{const r=await send('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});return r.result?.exceptionDetails?{error:r.result.exceptionDetails.text,detail:r.result.exceptionDetails.exception?.description}:r.result?.result?.value;};
 console.log(JSON.stringify(await evalJs(`({
  summary:document.getElementById('summary-section').hidden,
  documents:document.getElementById('documents-section').hidden,
  cards:document.getElementById('cards-section').hidden,
  gaps:document.getElementById('gaps-section').hidden,
  e3:document.getElementById('e3-section').hidden,
  topics:document.getElementById('topics-section').hidden,
  documentsHTML:document.getElementById('documents').innerHTML.length,
  cardsHTML:document.getElementById('cards').innerHTML.length,
  gapsHTML:document.getElementById('formal-gaps').innerHTML.length,
  e3HTML:document.getElementById('e3-list').innerHTML.length,
  topicsHTML:document.getElementById('topics').innerHTML.length,
  gapsText:document.getElementById('formal-gaps').innerText.slice(0,200),
  topicsText:document.getElementById('topics').innerText.slice(0,200)
})`),null,2));
 ws.close();
}
main().catch(e=>{console.error(e);process.exit(1);});
