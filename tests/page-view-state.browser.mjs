import assert from 'node:assert/strict'
// Run with a local Vite dev server and an isolated Chromium CDP test profile.
const [vitePort='5173', cdpPort='9222']=process.argv.slice(2)
const port=value=>{if(!/^\d{1,5}$/.test(value))throw Error('Expected local port');return value}
const page=(await (await fetch('http://127.0.0.1:'+port(cdpPort)+'/json/list')).json()).find(x=>x.type==='page')
const ws=new WebSocket(page.webSocketDebuggerUrl)
await new Promise(r=>ws.onopen=r)
let id=0
function call(method,params={}) {
 const request=++id
 return new Promise((resolve,reject)=>{
  const handler=e=>{const data=JSON.parse(e.data);if(data.id!==request)return;ws.removeEventListener('message',handler);if(data.error)reject(data.error);else resolve(data.result)}
  ws.addEventListener('message',handler);ws.send(JSON.stringify({id:request,method,params}))
 })
}
const wait=ms=>new Promise(r=>setTimeout(r,ms))
async function evaluate(expression){
 const res=await call('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true})
 if(res.exceptionDetails)throw Error(res.exceptionDetails.exception?.description??res.exceptionDetails.text)
 return res.result.value
}
async function until(expression){
 for(let i=0;i<80;i++){const value=await evaluate(expression);if(value)return value;await wait(80)}
 throw Error('Timed out: '+expression)
}
async function click(id){await evaluate("document.getElementById("+JSON.stringify(id)+").click()");await wait(100)}
async function scroll(top,container=false){await evaluate((container?"document.getElementById('pane')":"window")+".scrollTo(0,"+top+")");await wait(200)}
async function expectScroll(top,container=false){await until("Math.abs("+(container?"document.getElementById('pane').scrollTop":"window.scrollY")+"-"+top+") < 3")}
async function load(){
 await call('Page.navigate',{url:'http://127.0.0.1:'+port(vitePort)+'/tests/fixtures/page-view-state.html'})
 await until("!!document.querySelector('#normal')")
}
try {
 await load()
 // Isolated fixture only.
 await evaluate("for(const key of Object.keys(localStorage))if(key.startsWith('inlife:view:'))localStorage.removeItem(key)")
 await load()
 await click('choose')
 await scroll(800)
 await click('b')
 await expectScroll(0)
 await scroll(500)
 await click('a')
 await expectScroll(800)
 assert.equal(await evaluate("document.querySelector('#current-view').textContent"),'list')
 await click('close')
 await click('a')
 await expectScroll(800)
 await click('split')
 await expectScroll(800,true)
 await scroll(1200,true)
 await click('split')
 await expectScroll(1200)
 await click('b')
 await expectScroll(500)
 await click('delayed')
 await expectScroll(1200)
 await click('scope')
 await expectScroll(0)
 assert.equal(await evaluate("document.querySelector('#current-view').textContent"),'table')
 await click('scope')
 await expectScroll(1200)
 await load()
 await expectScroll(1200)
 assert.equal(await evaluate("document.querySelector('#current-view').textContent"),'list')
 console.log('PASS page navigation, close/reopen, split pane, deferred layout, workspace isolation, reload')
 await click('public')
 await until("!!document.querySelector('.shared-tree button')")
 await until("!!document.querySelector('.shared-document button.view-tab-label[title=List]') || !!document.querySelector('.shared-document button.view-more')")
 if (!await evaluate("!!document.querySelector('.shared-document button.view-tab-label[title=List]')"))
   await evaluate("document.querySelector('.shared-document button.view-more').click()")
 const viewButton = await until("document.querySelector('.shared-document button.view-tab-label[title=List]')?.outerHTML")
 console.log('public list button',viewButton.slice(0,200))
 await evaluate("document.querySelector('.shared-document button.view-tab-label[title=List]').click()")
 await until("!!document.querySelector('[data-export-view=list]')")
 await evaluate("document.querySelector('.shared-document .shared-check input').click()")
 await until("document.querySelector('.shared-document .shared-check input').checked")
 await evaluate("document.querySelector('.shared-tree > button').click()")
 await until("!document.querySelector('.shared-tree nav')")
 await scroll(750)
 await evaluate("location.hash='public-child'")
 await until("document.querySelector('.shared-title h1')?.textContent==='Public child'")
 await expectScroll(0)
 await scroll(300)
 await evaluate("location.hash='public-root'")
 await until("document.querySelector('.shared-title h1')?.textContent==='Root'")
 await expectScroll(750)
 await until("!!document.querySelector('[data-export-view=list]')")
 await until("!document.querySelector('.shared-tree nav')")
 await load()
 await click('public')
 await until("!!document.querySelector('[data-export-view=list]')")
 await until("!document.querySelector('.shared-tree nav')")
 await expectScroll(750)
 await until("document.querySelector('.shared-document .shared-check input').checked")
 assert.equal(await evaluate("Object.keys(localStorage).some(key=>key.startsWith('inlife:view:')&&key.includes('synthetic'))"),false)
 console.log('PASS public page scroll, tree state, database view and reload without saving the publication token')
} finally { ws.close() }
