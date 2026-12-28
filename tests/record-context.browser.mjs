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
 await call('Page.navigate',{url:'http://127.0.0.1:'+vitePort+'/tests/fixtures/extra-views.html'})
 for(const [layout,selector] of Object.entries({table:'tr[data-export-record=p1] .row-link',board:'.board-card[data-export-record=p1] .record-link',list:'.list-record-row[data-export-record=p1] .record-link',gallery:'.view-record[data-export-record=p1] .view-record-title',feed:'.view-record[data-export-record=p1] .view-record-title',timeline:'.timeline-row[data-record-menu=p1] .timeline-bar',calendar:'.calendar-event[data-export-record=p1]',map:'.leaflet-interactive[data-record-menu=p1]'})) {
   await click('[data-test-view='+layout+']'); await right(selector)
   await click('.record-actions-panel:popover-open button:first-child')
   assert.equal(await ev("document.querySelector('#opened').textContent"),'open:p1',layout)
   await until("!document.querySelector('.record-actions-panel:popover-open')")
   await right(selector); await call('Input.dispatchKeyEvent',{type:'keyDown',key:'Escape',code:'Escape',windowsVirtualKeyCode:27}); await call('Input.dispatchKeyEvent',{type:'keyUp',key:'Escape',code:'Escape',windowsVirtualKeyCode:27}); await until("!document.querySelector('.record-actions-panel:popover-open')")
   if(layout==='table') { await right('tr[data-export-record=p1] input[aria-label=Budget]'); await click('.record-actions-panel:popover-open button:first-child'); await until("!document.querySelector('.record-actions-panel:popover-open')") }
   console.log('PASS '+layout)
 }
} finally { await call('Browser.close').catch(()=>{});ws.close() }
