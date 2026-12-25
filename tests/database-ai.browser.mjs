import assert from 'node:assert/strict'
const [vitePort='5201',cdpPort='9231']=process.argv.slice(2)
const page=(await (await fetch('http://127.0.0.1:'+cdpPort+'/json/list')).json()).find(x=>x.type==='page')
const ws=new WebSocket(page.webSocketDebuggerUrl)
await new Promise(r=>ws.onopen=r)
let id=0
function call(method,params={}) {
  const request=++id
  return new Promise((resolve,reject)=>{
    const listener=e=>{const data=JSON.parse(e.data);if(data.id!==request)return;ws.removeEventListener('message',listener);data.error?reject(data.error):resolve(data.result)}
    ws.addEventListener('message',listener);ws.send(JSON.stringify({id:request,method,params}))
  })
}
async function evaluate(expression){const res=await call('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});if(res.exceptionDetails)throw Error(res.exceptionDetails.exception?.description??res.exceptionDetails.text);return res.result.value}
const wait=ms=>new Promise(r=>setTimeout(r,ms))
async function until(expression){for(let i=0;i<80;i++){if(await evaluate(expression))return;await wait(100)}throw Error('Missing '+expression+'\n'+await evaluate('document.body.innerText'))}

const click=selector=>evaluate('document.querySelector('+JSON.stringify(selector)+').click()')
async function ask(plan){
 await evaluate('window.dbPlan='+JSON.stringify(plan))
 await evaluate("(()=>{const t=document.querySelector('.database-ai-dialog textarea');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(t,'Test request');t.dispatchEvent(new Event('input',{bubbles:true}))})()")
 await until("!!document.querySelector('.database-ai-dialog button[type=submit]:not(:disabled)')")
 await click('.database-ai-dialog button[type=submit]')
}
const data=async()=>JSON.parse(await evaluate("document.getElementById('data').textContent"))
try{
 await call('Network.enable');await call('Network.setBlockedURLs',{urls:['https://*']})
 await call('Page.navigate',{url:'http://127.0.0.1:'+vitePort+'/tests/fixtures/database-ai.html'})
 await until("!!document.querySelector('.database-ai-trigger')")
 await evaluate("sessionStorage.setItem('test:aiConnected','1')")
 await click('.database-ai-trigger')
 await until("!!document.querySelector('.database-ai-dialog textarea')")
 assert.equal(await evaluate("window.aiRequests.filter(r=>r.action==='prompt').length"),0)
 await ask({edits:[{row:'r1',field:'f1',value:'new'}],add:[{title:'Gamma',cells:{f1:'created',f2:3}}],search:'Gamma',sort:[{field:'f2',direction:'desc'}]})
 await until("!!document.querySelector('.database-ai-diff')")
 assert.equal((await data()).rows[0].cells.text,'old')
 const sent=await evaluate("window.aiRequests.filter(r=>r.action==='prompt').at(-1).args.input")
 assert.ok(!sent.includes('PRIVATE'));assert.ok(sent.includes('Alpha'))
 await click('.database-ai-dialog .chatgpt-result .primary')
 await until("JSON.parse(document.getElementById('data').textContent).rows.length===3")
 assert.equal((await data()).rows[0].cells.text,'new')
 assert.equal((await data()).rows[2].cells.num,3)
 assert.equal((await data()).views[0].sorts[0].fieldId,'num')
 assert.equal(await evaluate("document.querySelector('.database-search input').value"),'Gamma')
 await until("!document.querySelector('.database-ai-dialog')")
 await click('.database-search-clear')
 await click('.database-ai-trigger')
 await until("!!document.querySelector('.database-ai-dialog textarea')")
 await ask({edits:[{row:'outside',field:'f1',value:'BAD'}]})
 await until("!!document.querySelector('.database-ai-dialog [role=alert]')")
 assert.ok(!await evaluate("!!document.querySelector('.database-ai-dialog .chatgpt-result .primary')"))
 await ask({edits:[{row:'r3',field:'f1',value:'edited'}]})
 await until("!!document.querySelector('.database-ai-diff')")
 await click('#mutate')
 await until("document.querySelector('.database-ai-dialog .chatgpt-result .primary').disabled")
 console.log('Database AI: scope, no automatic sending, validation, preview, update/add/search/sort, stale rejection passed')
}finally{await call('Browser.close').catch(()=>undefined);ws.close()}
