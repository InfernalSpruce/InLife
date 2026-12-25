import assert from 'node:assert/strict'
const [vitePort='5272',cdpPort='9467']=process.argv.slice(2)
const target=(await(await fetch('http://127.0.0.1:'+cdpPort+'/json/list')).json()).find(x=>x.type==='page')
const ws=new WebSocket(target.webSocketDebuggerUrl);await new Promise(r=>ws.onopen=r)
let id=0
function call(method,params={}){return new Promise((resolve,reject)=>{let n=++id;const listener=e=>{const d=JSON.parse(e.data);if(d.id!==n)return;ws.removeEventListener('message',listener);d.error?reject(d.error):resolve(d.result)};ws.addEventListener('message',listener);ws.send(JSON.stringify({id:n,method,params}))})}
async function ev(expression){const r=await call('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});if(r.exceptionDetails)throw Error(r.exceptionDetails.exception?.description??r.exceptionDetails.text);return r.result.value}
const wait=ms=>new Promise(r=>setTimeout(r,ms))
const state=()=>ev('JSON.parse(document.querySelector("#value").textContent)')
async function clear(){await ev('document.querySelector("input").focus();document.querySelector("input").select()');await call('Input.dispatchKeyEvent',{type:'rawKeyDown',key:'Backspace',code:'Backspace',windowsVirtualKeyCode:8});await call('Input.dispatchKeyEvent',{type:'keyUp',key:'Backspace',code:'Backspace',windowsVirtualKeyCode:8});await wait(100)}
async function type(parts){for(const text of parts){await call('Input.insertText',{text});await wait(80)}}
try{
 await call('Network.enable');await call('Network.setBlockedURLs',{urls:['https://*']})
 await call('Page.navigate',{url:'http://127.0.0.1:'+vitePort+'/tests/fixtures/number-cell-audit.html'})
 for(let i=0;i<80;i++){if(await ev('!!document.querySelector("input")'))break;await wait(100)}
 await ev('document.querySelector("input").focus()')
 await type(['-','1','.','5']);assert.equal(await state(),-1.5)
 await clear();assert.equal(await state(),'')
 await type(['2',',','7']);assert.equal(await state(),2.7)
 await clear();await type(['1','e','-','3']);assert.equal(await state(),0.001)
 await clear();await type(['0']);assert.equal(await state(),0)
 await ev('document.querySelector("input").blur()');assert.equal(await state(),0)
 assert.match(await ev('document.querySelector("input[aria-label=Money]").value'),/12,25/)
 await ev('document.querySelector("input[aria-label=Money]").focus()');await wait(100)
 assert.equal(await ev('document.querySelector("input[aria-label=Money]").value'),'12.25')
 await ev('document.querySelector("input[aria-label=Money]").select()')
 await type(['-','1','2',',','7','5'])
 assert.equal(await ev('JSON.parse(document.querySelector("#money").textContent)'),-12.75)
 await ev('document.querySelector("input[aria-label=Money]").blur()');await wait(100)
 assert.match(await ev('document.querySelector("input[aria-label=Money]").value'),/12,75/)
 console.log('PASS number entry: minus, dot, decimal comma, exponent, clear and zero')
}finally{await call('Browser.close').catch(()=>undefined);ws.close()}
