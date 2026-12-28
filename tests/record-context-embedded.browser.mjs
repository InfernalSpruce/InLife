import assert from 'node:assert/strict'
const [vitePort='5195',cdpPort='9241']=process.argv.slice(2)
const page=(await (await fetch('http://127.0.0.1:'+cdpPort+'/json/list')).json()).find(x=>x.type==='page')
const ws=new WebSocket(page.webSocketDebuggerUrl)
await new Promise(r=>ws.onopen=r)
let id=0
function call(method,params={}) {return new Promise((resolve,reject)=>{let n=++id;const listener=e=>{const d=JSON.parse(e.data);if(d.id!==n)return;ws.removeEventListener('message',listener);d.error?reject(d.error):resolve(d.result)};ws.addEventListener('message',listener);ws.send(JSON.stringify({id:n,method,params}))})}
async function ev(expression){const r=await call('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});if(r.exceptionDetails)throw Error(r.exceptionDetails.exception?.description??r.exceptionDetails.text);return r.result.value}
const wait=ms=>new Promise(r=>setTimeout(r,ms))
async function until(expression){for(let i=0;i<80;i++){if(await ev(expression))return;await wait(100)}throw Error(expression)}
async function click(selector){await until('!!document.querySelector('+JSON.stringify(selector)+')');await ev('document.querySelector('+JSON.stringify(selector)+').click()');await wait(180)}
async function right(selector) {
  await until('!!document.querySelector('+JSON.stringify(selector)+')')
  const [x,y]=await ev('(()=>{const e=document.querySelector('+JSON.stringify(selector)+'); e.scrollIntoView({block:"center",inline:"center"}); const r=e.getBoundingClientRect();return [r.left+r.width/2,r.top+r.height/2]})()')
  for(const type of ['mousePressed','mouseReleased']) await call('Input.dispatchMouseEvent',{type,x,y,button:'right',clickCount:1})
  await until("!!document.querySelector('.record-actions-panel:popover-open')")
  const popup=await ev("(()=>{const p=document.querySelector('.record-actions-panel:popover-open'),r=p.getBoundingClientRect();return [r.left,r.right,r.top,r.bottom,innerWidth,innerHeight,p.querySelectorAll('button').length]})()")
  assert.ok(popup[0]>=0&&popup[1]<=popup[4]+1&&popup[2]>=0&&popup[3]<=popup[5]+1&&popup[6]>=5, JSON.stringify(popup))
}
try {
 await call('Page.enable');await call('Network.enable');await call('Network.setBlockedURLs',{urls:['https://*']})
 await call('Emulation.setDeviceMetricsOverride',{width:1280,height:840,deviceScaleFactor:1,mobile:false})
 await call('Page.navigate',{url:'http://127.0.0.1:'+vitePort+'/tests/fixtures/mobile-database.html'})
 await until("!!document.querySelector('.board-card')")
 console.log(await ev("(()=>{const e=document.querySelector('.board-card .record-link');return [e.closest('[contenteditable=true]')?.className,e.closest('[contenteditable]')?.getAttribute('contenteditable')]})()"))
 const menuLabels=()=>ev("[...document.querySelectorAll('.record-actions-panel:popover-open button')].map(button=>button.innerText.trim())")
 await click('.board-card .record-actions-trigger')
 await until("!!document.querySelector('.record-actions-panel:popover-open')")
 const ellipsisLabels=await menuLabels()
 assert.ok(ellipsisLabels.includes('\u0423\u0434\u0430\u043b\u0438\u0442\u044c'))
 await call('Input.dispatchKeyEvent',{type:'keyDown',key:'Escape',code:'Escape',windowsVirtualKeyCode:27})
 await call('Input.dispatchKeyEvent',{type:'keyUp',key:'Escape',code:'Escape',windowsVirtualKeyCode:27})
 await until("!document.querySelector('.record-actions-panel:popover-open')")
 await right('.board-card .record-link')
 assert.deepEqual(await menuLabels(),ellipsisLabels)
 await click('.record-actions-panel:popover-open button:first-child')
 assert.equal(await ev("document.querySelector('#action').textContent"),'open:record')
 console.log('PASS embedded Editor database right click')
} finally { await call('Browser.close').catch(()=>{});ws.close() }
