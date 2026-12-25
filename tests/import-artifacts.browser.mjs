import assert from 'node:assert/strict'
const [vitePort='5189',cdpPort='9234']=process.argv.slice(2)
const page=(await (await fetch('http://127.0.0.1:'+cdpPort+'/json/list')).json()).find(x=>x.type==='page')
const ws=new WebSocket(page.webSocketDebuggerUrl)
await new Promise(r=>ws.onopen=r)
let id=0
function call(method,params={}) {return new Promise((resolve,reject)=>{const n=++id;const listener=e=>{const d=JSON.parse(e.data);if(d.id!==n)return;ws.removeEventListener('message',listener);d.error?reject(d.error):resolve(d.result)};ws.addEventListener('message',listener);ws.send(JSON.stringify({id:n,method,params}))})}
async function ev(expression){const r=await call('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});if(r.exceptionDetails)throw Error(r.exceptionDetails.exception?.description??r.exceptionDetails.text);return r.result.value}
const wait=ms=>new Promise(r=>setTimeout(r,ms))
async function until(expression){for(let i=0;i<200;i++){const value=await ev(expression);if(value)return value;await wait(100)} throw Error(expression)}
async function click(selector){await until('!!document.querySelector('+JSON.stringify(selector)+')'); const p=await ev('(()=>{const el=document.querySelector('+JSON.stringify(selector)+');el.scrollIntoView({block:"nearest"});const r=el.getBoundingClientRect();return [r.x+r.width/2,r.y+r.height/2]})()'); for(const type of ['mousePressed','mouseReleased'])await call('Input.dispatchMouseEvent',{type,x:p[0],y:p[1],button:'left',clickCount:1})}
const second='space-11111111-1111-4111-8111-111111111111'
const first={schema:1,pages:[{id:'home',title:'副本 Курс',parentId:null,icon:'',databaseIds:[],blocks:[
  {id:'p',type:'paragraph',content:[{type:'text',text:'Заметка 文',styles:{}}],children:[],props:{}},
  {id:'cn',type:'paragraph',content:[{type:'text',text:'中文',styles:{}}],children:[],props:{}}
]},{id:'protected',title:'Китайский 文',parentId:null,icon:'',databaseIds:[],blocks:[]},{id:'duplicate',title:'副本 Intentional course',parentId:null,icon:'',databaseIds:[],blocks:[]}],databases:[]}
const another={...first,pages:[{...first.pages[0],title:'副本 Another'}]}
try {
 await call('Page.enable'); await call('Network.enable'); await call('Network.setBlockedURLs',{urls:['https://*']})
 await call('Page.navigate',{url:'http://127.0.0.1:'+vitePort+'/'})
 await until("!!document.querySelector('.workspace-settings-button')")
 await ev(`(async()=>{const {writeLocal}=await import('/src/storage.ts'); await writeLocal('workspaces','local',{data:${JSON.stringify(first)},revision:null,dirty:false,localWriteId:crypto.randomUUID()}); await writeLocal('workspaces','local:${second}',{data:${JSON.stringify(another)},revision:null,dirty:false}); await writeLocal('workspaces','local:spaces', [{id:'main',name:'First fixture'},{id:'${second}',name:'Second fixture'}]); return true})()`)
 await call('Page.reload',{ignoreCache:true})
 await until("document.body.innerText.includes('Заметка 文')")
 await click('.workspace-settings-button')
 await until("!!document.querySelector('#workspace-settings:popover-open')")
 await wait(180)
 await ev("Array.from(document.querySelectorAll('#workspace-settings button')).find(e=>e.textContent.includes('Очистить следы импорта')).id='artifact-open'")
 await until("!!document.querySelector('#artifact-open:not(:disabled)')")
 await click('#artifact-open')
 await wait(300)
 await until("!!document.querySelector('dialog[open][aria-label=\"Очистить следы импорта\"]')")
 const d='dialog[open][aria-label="Очистить следы импорта"]'
 await click(d+' .button.secondary')
 await until("document.body.innerText.includes('Second fixture')")
 assert.ok(await ev("document.body.innerText.includes('First fixture')"))
 assert.equal(await ev("document.querySelectorAll('.import-artifact-list input:checked').length"),0)
 assert.equal(await ev("document.querySelectorAll('.import-artifact-list input:disabled').length"),2)
 assert.equal(await ev("document.querySelectorAll('.import-artifact-space').length"),2)
 await ev("Array.from(document.querySelectorAll('.import-artifact-list label')).find(e=>e.textContent.includes('副本 Курс')).querySelector('input').id='copy-check'")
 await click('#copy-check')
 await click(d+' .button.primary')
 await until("document.body.innerText.includes('Очистка сохранена')")
 const data=await ev("(async()=>{const {readLocal}=await import('/src/storage.ts');return [await readLocal('workspaces','local'),await readLocal('workspaces','import-artifacts-backup:local'),await readLocal('workspaces','local:"+second+"')]})()")
 assert.equal(data[0].data.pages.find(p=>p.id==='home').title,'Курс')
 assert.equal(data[1][0].data.pages.find(p=>p.id==='home').title,'副本 Курс')
 assert.equal(data[2].data.pages[0].title,'副本 Another')
 assert.ok(await ev("!!document.querySelector('.import-artifact-backups')"))
 await click(d+' .dialog-top button')
 await call('Page.reload',{ignoreCache:true})
 await until("document.body.innerText.includes('Курс') && document.body.innerText.includes('Заметка 文')")
 await click('.workspace-settings-button')
 await until("!!document.querySelector('#workspace-settings:popover-open')")
 await wait(180)
 await ev("Array.from(document.querySelectorAll('#workspace-settings button')).find(e=>e.textContent.includes('Очистить следы импорта')).id='artifact-open'")
 await until("!!document.querySelector('#artifact-open:not(:disabled)')")
 await click('#artifact-open')
 await wait(300)
 await click(d+' .button.secondary')
 await until("document.body.innerText.includes('Second fixture')")
 await ev("Array.from(document.querySelectorAll('.import-artifact-list label')).find(e=>e.textContent.includes('Возможный след')).querySelector('input').id='mixed-check'")
 await click('#mixed-check')
 await click(d+' .button.primary')
 await until("document.body.innerText.includes('Очистка сохранена')")
 const repaired=await ev("(async()=>{const {readLocal}=await import('/src/storage.ts');return [await readLocal('workspaces','local'),await readLocal('workspaces','import-artifacts-backup:local')]})()")
 assert.equal(repaired[0].data.pages.find(p=>p.id==='home').title,'Курс')
 assert.equal(repaired[0].data.pages.find(p=>p.id==='protected').title,'Китайский 文')
 assert.equal(repaired[0].data.pages.find(p=>p.id==='duplicate').title,'副本 Intentional course')
 assert.ok(repaired[0].data.pages.find(p=>p.id==='home').blocks[0].content[0].text.includes('Заметка'))
 assert.ok(!repaired[0].data.pages.find(p=>p.id==='home').blocks[0].content[0].text.includes('文'))
 assert.equal(repaired[0].data.pages.find(p=>p.id==='home').blocks[1].content[0].text,'中文')
 assert.equal(repaired[1].length,2)
 console.log('Actual app settings: two spaces scanned, explicit selective repair, preserved Chinese content, durable backups, reload verified.')
} finally { ws.close() }
