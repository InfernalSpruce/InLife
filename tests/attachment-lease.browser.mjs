import assert from 'node:assert/strict'
const [vitePort='5216',cdpPort='9315']=process.argv.slice(2)
const page=(await (await fetch('http://127.0.0.1:'+cdpPort+'/json/list')).json()).find(x=>x.type==='page')
const ws=new WebSocket(page.webSocketDebuggerUrl)
await new Promise(r=>ws.onopen=r)
let id=0
function call(method,params={}) {return new Promise((resolve,reject)=>{let n=++id;const listener=e=>{const d=JSON.parse(e.data);if(d.id!==n)return;ws.removeEventListener('message',listener);d.error?reject(d.error):resolve(d.result)};ws.addEventListener('message',listener);ws.send(JSON.stringify({id:n,method,params}))})}
async function ev(expression){const r=await call('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});if(r.exceptionDetails)throw Error(r.exceptionDetails.exception?.description??r.exceptionDetails.text);return r.result.value}
const wait=ms=>new Promise(r=>setTimeout(r,ms))
async function until(expression){for(let i=0;i<180;i++){if(await ev(expression))return;await wait(100)}throw Error(expression)}
try {
 await call('Network.enable');await call('Network.setBlockedURLs',{urls:['https://*']})
 await call('Page.navigate',{url:'http://127.0.0.1:'+vitePort+'/tests/fixtures/attachment-lease.html'})
 await until("document.querySelector('img.first')?.naturalWidth>0 && document.querySelector('img.second')?.naturalWidth>0")
 const old=await ev("document.querySelector('img.first').src")
 assert.equal(await ev("document.querySelector('img.second').src"),old)
 await ev("document.querySelector('#first').click()")
 await until("!document.querySelector('img.first')")
 assert.equal(await ev("document.querySelector('img.second').naturalWidth"),1)
 assert.ok(await ev(`fetch(${JSON.stringify(old)}).then(r=>r.ok)`))
 await ev("document.querySelector('#second').click()")
 await until("!document.querySelector('img.second')")
 await until(`fetch(${JSON.stringify(old)}).then(()=>false,()=>true)`)
 await ev("document.querySelector('#first').click()")
 await until("document.querySelector('img.first')?.naturalWidth>0")
 assert.notEqual(await ev("document.querySelector('img.first').src"),old)
 console.log('PASS real IndexedDB blob shared by two previews, revoked when closed, recreated on reopening')
} finally { await call('Browser.close').catch(()=>undefined);ws.close() }
