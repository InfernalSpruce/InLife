import assert from 'node:assert/strict'
const [vitePort='5183',cdpPort='9235']=process.argv.slice(2)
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
try{

 await call('Page.navigate',{url:'http://127.0.0.1:'+vitePort+'/tests/fixtures/chatgpt.html'})
 await until("!!document.querySelector('.ai-page-action button')")
 await evaluate("document.querySelector('.ai-page-action button').click()")
 await until("!!document.querySelector('dialog.chatgpt-dialog select option[value=mock]')")
 assert.ok(await evaluate("document.querySelector('.chatgpt-context pre').textContent.includes('Leading paragraph')"))
 await evaluate("(()=>{const t=document.querySelector('dialog textarea');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(t,'Напиши');t.dispatchEvent(new Event('input',{bubbles:true}))})()")
 await until("Array.from(document.querySelectorAll('dialog button')).some(b=>b.textContent.includes('Отправить')&&!b.disabled)")
 await evaluate("Array.from(document.querySelectorAll('dialog button')).find(b=>b.textContent.includes('Отправить')).click()")
 await until("!!document.querySelector('.chatgpt-result')")
 assert.ok(!(await evaluate("document.querySelector('.bn-editor').innerText")).includes('Edited selection'))
 await evaluate("document.querySelector('.chatgpt-result .primary').click()")
 await until("document.querySelector('.bn-editor').innerText.includes('Edited selection')")
 await wait(150)
 await call('Input.dispatchKeyEvent',{type:'rawKeyDown',key:'z',code:'KeyZ',windowsVirtualKeyCode:90,modifiers:2})
 await call('Input.dispatchKeyEvent',{type:'keyUp',key:'z',code:'KeyZ',windowsVirtualKeyCode:90,modifiers:2})
 await until("!document.querySelector('.bn-editor').innerText.includes('Edited selection')")
 await evaluate("(()=>{const el=document.querySelector('[data-id=before] .bn-inline-content');el.focus();const range=document.createRange();range.selectNodeContents(el);getSelection().removeAllRanges();getSelection().addRange(range);document.dispatchEvent(new Event('selectionchange'))})()")
 await wait(250)
 await evaluate("document.querySelector('.ai-page-action button').click()")
 await until("!!document.querySelector('dialog.chatgpt-dialog select option[value=mock]')")
 assert.equal(await evaluate("document.querySelector('.chatgpt-context pre').textContent"),'Leading paragraph first line')
 await evaluate("(()=>{const t=document.querySelector('dialog textarea');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(t,'Исправь');t.dispatchEvent(new Event('input',{bubbles:true}))})()")
 await until("Array.from(document.querySelectorAll('dialog button')).some(b=>b.textContent.includes('Отправить')&&!b.disabled)")
 await evaluate("Array.from(document.querySelectorAll('dialog button')).find(b=>b.textContent.includes('Отправить')).click()")
 await until("!!document.querySelector('.chatgpt-result')")
 assert.ok(!(await evaluate("window.aiRequests.filter(r=>r.action==='prompt').at(-1).args.input")).includes('Trailing paragraph'))
 await evaluate("document.querySelector('.chatgpt-result .primary').click()")
 await until("document.querySelector('[data-id=before] .bn-inline-content').textContent==='Edited selection'")
 assert.match(await evaluate("document.querySelector('[data-id=after] .bn-inline-content').textContent"),/Trailing paragraph/)
 console.log('Mock ChatGPT page and selection, preview, apply and undo passed')
}finally{ws.close()}

