import assert from 'node:assert/strict'
const [vitePort='5193',cdpPort='9238']=process.argv.slice(2)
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

async function clickAt(x,y,modifiers=0){
 for(const type of ['mousePressed','mouseReleased'])await call('Input.dispatchMouseEvent',{type,x,y,button:'left',clickCount:1,modifiers});
 await wait(100)
}
async function grip(id,modifiers=0){
 const r=await evaluate("document.querySelector('[data-id="+id+"].bn-block .bn-inline-content').getBoundingClientRect().toJSON()")
 await call('Input.dispatchMouseEvent',{type:'mouseMoved',x:r.left+20,y:r.top+r.height/2})
 await until("document.querySelector('.block-grip')?.dataset.blockId==='"+id+"'")
 const g=await evaluate("document.querySelector('.block-grip').getBoundingClientRect().toJSON()")
 await clickAt(g.left+g.width/2,g.top+g.height/2,modifiers)
}
async function openAi(id){
 await grip(id)
 await until("!!document.querySelector('.block-actions-popover')")
 await evaluate("Array.from(document.querySelectorAll('.block-actions-popover button')).find(b=>b.textContent.trim()==='ChatGPT').click()")
 await until("!!document.querySelector('.chatgpt-compose-dialog[open] .chatgpt-composer textarea')")
}
async function setText(selector,text){
 await evaluate("(()=>{const t=document.querySelector("+JSON.stringify(selector)+");Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(t,"+JSON.stringify(text)+");t.dispatchEvent(new Event('input',{bubbles:true}))})()")
}
async function send(){
 await setText('.chatgpt-composer textarea','Rewrite')
 await until("!!document.querySelector('.chatgpt-composer button:not(:disabled)')")
 await evaluate("document.querySelector('.chatgpt-composer button').click()")
 await until("!!document.querySelector('.chatgpt-result')")
}
async function undo(){
 await wait(150)
 for(const type of ['rawKeyDown','keyUp'])await call('Input.dispatchKeyEvent',{type,key:'z',code:'KeyZ',windowsVirtualKeyCode:90,modifiers:2})
}
const body=id=>evaluate("document.querySelector('[data-id="+id+"].bn-block .bn-inline-content').textContent")
try{
 await call('Network.enable');await call('Network.setBlockedURLs',{urls:['https://*']})
 await call('Page.navigate',{url:'http://127.0.0.1:'+vitePort+'/tests/fixtures/chatgpt.html'})
 await until("!!document.querySelector('.bn-editor')")
 await evaluate("sessionStorage.setItem('test:aiConnected','1');location.reload()")
 await until("!!document.querySelector('[data-id=before].bn-block')")
 await openAi('before')
 assert.equal(await evaluate("document.querySelector('.chatgpt-context pre').textContent"),'Leading paragraph first line')
 await send()
 assert.equal(await body('before'),'Leading paragraph first line')
 assert.ok(!(await evaluate("window.aiRequests.filter(r=>r.action==='prompt').at(-1).args.input")).includes('Trailing paragraph'))
 await evaluate("document.querySelector('.chatgpt-result .primary').click()")
 await until("document.querySelector('[data-id=before].bn-block .bn-inline-content').textContent==='Edited selection'")
 assert.equal(await body('middle'),'Unselected private sibling')
 await undo()
 await until("document.querySelector('[data-id=before].bn-block .bn-inline-content').textContent==='Leading paragraph first line'")
 await grip('before',2)
 await grip('after',2)
 assert.deepEqual(await evaluate("[...document.querySelectorAll('.whole-block-selected')].map(e=>e.dataset.id)"),['before','after'])
 await openAi('after')
 const context=await evaluate("document.querySelector('.chatgpt-context pre').textContent")
 assert.equal(context,'Блок 1:\nLeading paragraph first line\n\nБлок 2:\nTrailing paragraph for selection testing.')
 await send()
 assert.ok(!(await evaluate("window.aiRequests.filter(r=>r.action==='prompt').at(-1).args.input")).includes('Unselected private'))
 assert.equal(await evaluate("document.querySelector('.chatgpt-result .primary').disabled"),true)
 await setText('.chatgpt-result textarea','Edited first\nEdited last')
 await until("!document.querySelector('.chatgpt-result .primary').disabled")
 await evaluate("document.querySelector('.chatgpt-result .primary').click()")
 await until("document.querySelector('[data-id=after].bn-block .bn-inline-content').textContent==='Edited last'")
 assert.equal(await body('before'),'Edited first')
 assert.equal(await body('middle'),'Unselected private sibling');assert.equal(await body('nested'),'Unselected private child')
 await undo()
 await until("document.querySelector('[data-id=after].bn-block .bn-inline-content').textContent==='Trailing paragraph for selection testing.'")
 assert.equal(await body('before'),'Leading paragraph first line')
 await openAi('middle')
 assert.equal(await evaluate("document.querySelector('.chatgpt-context pre').textContent"),'Unselected private sibling')
 await send()
 await evaluate("document.querySelector('.chatgpt-result .primary').click()")
 await until("document.querySelector('[data-id=middle].bn-block .bn-inline-content').textContent==='Edited selection'")
 assert.equal(await body('nested'),'Unselected private child')
 await undo()
 await until("document.querySelector('[data-id=middle].bn-block .bn-inline-content').textContent==='Unselected private sibling'")
 await openAi('before')
 assert.equal(await evaluate("document.querySelector('.chatgpt-context pre').textContent"),'Leading paragraph first line')
 await until("!document.querySelectorAll('.chatgpt-mode button')[1].disabled")
 await evaluate("document.querySelectorAll('.chatgpt-mode button')[1].click()")
 await until("document.querySelectorAll('.chatgpt-mode button')[1].getAttribute('aria-pressed')==='true'")
 await send()
 await evaluate("document.querySelector('.chatgpt-result .primary').click()")
 await until("document.querySelector('.bn-editor').innerText.includes('Edited selection')")
 await until("document.querySelector('[data-id=before].bn-block .bn-inline-content').textContent==='Leading paragraph first line' && document.querySelectorAll('.bn-editor>.bn-block-group>.bn-block-outer>.bn-block').length===4")
 const order=await evaluate("[...document.querySelectorAll('.bn-editor>.bn-block-group>.bn-block-outer>.bn-block')].map(b=>b.querySelector('.bn-inline-content').textContent)")
 assert.deepEqual(order,['Leading paragraph first line','Edited selection','Unselected private sibling','Trailing paragraph for selection testing.'])
 await undo()
 await until("!document.querySelector('.bn-editor').innerText.includes('Edited selection')")
 console.log('ChatGPT block menu: single/multiple context isolation, preview, ID-preserving replacement, nested child retained, insert after and undo passed')
}finally{await call('Browser.close').catch(()=>undefined);ws.close()}
