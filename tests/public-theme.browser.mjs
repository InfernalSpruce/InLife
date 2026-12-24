import assert from 'node:assert/strict'
const [vitePort='5173', cdpPort='9222']=process.argv.slice(2)
if(![vitePort,cdpPort].every(v=>/^\d{1,5}$/.test(v)))throw Error('Use local ports')
const page=(await (await fetch('http://127.0.0.1:'+cdpPort+'/json/list')).json()).find(x=>x.type==='page')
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
async function evaluate(expression){
  const res=await call('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true})
  if(res.exceptionDetails)throw Error(res.exceptionDetails.exception?.description??res.exceptionDetails.text)
  return res.result.value
}
const wait=ms=>new Promise(r=>setTimeout(r,ms))
try{
 for(const theme of ['light','dark']){
  await call('Page.navigate',{url:'http://127.0.0.1:'+vitePort+'/tests/fixtures/public-theme.html?theme='+theme})
  let ready=false
  for(let i=0;i<100;i++){if(await evaluate("!!document.querySelector('.shared-page .bn-editor a[href=\"https://example.test/\"]')")){ready=true;break}await wait(100)}
  assert.ok(ready, 'public editor loaded')
  assert.equal(await evaluate("document.querySelector('.shared-page').textContent.includes('PRIVATE_REFERENCE_TITLE')"),false)
  assert.equal(await evaluate("!!document.querySelector('.shared-page [href=\"#private-target\"]')"),false)
  assert.equal(await evaluate("document.querySelector('.shared-page').textContent.includes('PRIVATE_DELETED_TITLE')"),false)
  assert.equal(await evaluate("document.querySelector('#private .deleted-page-reference').textContent"),'PRIVATE_DELETED_TITLE')
  assert.equal(await evaluate("!!document.querySelector('#private .deleted-page-reference a')"),false)

  const result=await evaluate(`(()=>{
    const get=sel=>getComputedStyle(document.querySelector(sel)).color
    const color=sel=>getComputedStyle(document.querySelector(sel)).getPropertyValue('--accent-dark').trim()
    const privateLink=get('#private a[href="https://example.test/"]')
    const publicLink=get('.shared-page a[href="https://example.test/"]')
    const nav=get('.shared-tree a[href="#public-child"]')
    const treeColor=color('.shared-tree')
    const editor=document.querySelector('.shared-page .bn-editor')
    const expected=document.querySelector('#private .bn-editor')
    return {privateLink,publicLink,nav,treeColor,publicScheme:editor.dataset.colorScheme,privateScheme:expected.dataset.colorScheme,card:get('.shared-page .page-link-title')}
  })()`)
  console.log(theme,result)
  assert.equal(result.publicLink,theme==='dark'?'rgb(146, 190, 255)':'rgb(7, 86, 179)')
  assert.equal(result.publicScheme,result.privateScheme)
  assert.equal(result.card,theme==='dark'?'rgb(215, 215, 214)':'rgb(35, 35, 35)')
  assert.equal(result.nav,theme==='dark'?'rgb(146, 190, 255)':'rgb(7, 86, 179)')
 }
 const update=await evaluate(`(async()=>{
  document.querySelector('.share-feedback button').click()
  await new Promise(r=>setTimeout(r,20))
  document.querySelector('.share-feedback button:last-child').click()
  return {sql:document.body.dataset.copiedSql,editor:document.querySelector('.share-feedback a').href,rechecked:document.body.dataset.rechecked}
 })()`)
 assert.match(update.sql,/^begin;/)
 assert.match(update.sql,/add column if not exists selected_children/)
 assert.ok(!update.sql.includes('create table if not exists public.inlife_workspaces'))
 assert.equal(update.editor,'https://supabase.com/dashboard/project/testproject/sql/new')
 assert.equal(update.rechecked,'true')
 console.log('PASS public light/dark theme and schema upgrade helper')
}finally{ws.close()}
