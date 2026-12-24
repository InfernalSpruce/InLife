import assert from 'node:assert/strict'
const [vitePort='5189',cdpPort='9234']=process.argv.slice(2)
const page = (await (await fetch('http://127.0.0.1:'+cdpPort+'/json/list')).json()).find(x=>x.type==='page')
assert.ok(page)
const socket=new WebSocket(page.webSocketDebuggerUrl)
await new Promise((resolve,reject)=>{socket.onopen=resolve;socket.onerror=reject})
let id=0
function call(method,params={}){
  const key=++id
  return new Promise((resolve,reject)=>{
    const listener=e=>{const r=JSON.parse(e.data);if(r.id!==key)return;socket.removeEventListener('message',listener);r.error?reject(r.error):resolve(r.result)}
    socket.addEventListener('message',listener);socket.send(JSON.stringify({id:key,method,params}))
  })
}
async function evaluate(expression){
  const r=await call('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true})
  if(r.exceptionDetails)throw Error(r.exceptionDetails.exception?.description??r.exceptionDetails.text)
  return r.result.value
}
async function until(expression){
  for(let n=0;n<100;n++){const value=await evaluate(expression);if(value)return value;await new Promise(r=>setTimeout(r,100))}
  throw Error('Timed out: '+expression+' body: '+await evaluate('document.body.innerText.slice(0,1000)'))
}
async function click(expression){
  const r=await evaluate('(()=>{const e='+expression+';e.scrollIntoView({block:"center"});const r=e.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()')
  await call('Input.dispatchMouseEvent',{type:'mousePressed',x:r.x,y:r.y,button:'left',buttons:1,clickCount:1})
  await call('Input.dispatchMouseEvent',{type:'mouseReleased',x:r.x,y:r.y,button:'left',buttons:0,clickCount:1})
}
try{
  await call('Network.enable')
  await call('Network.setBlockedURLs',{urls:['https://codepen.io/*','https://miro.com/*']})
  await call('Page.navigate',{url:'http://127.0.0.1:'+vitePort+'/tests/fixtures/live-integrations.html'})
  await until('!!document.querySelector(".live-service-view[data-service=miro]")')
  assert.equal(await evaluate('!!document.querySelector(".live-service-view[data-service=miro] iframe")'),false)
  assert.ok(await evaluate('!!document.querySelector("[data-id=miro] .drive-document-toolbar svg.service-logo rect")'), 'Miro brand mark')
  await click('document.querySelector(".live-service-view[data-service=miro] button")')
  await until('!!document.querySelector(".live-service-view[data-service=miro] iframe")')
  assert.equal(await evaluate('document.querySelector(".live-service-view[data-service=miro] iframe").src'),'https://miro.com/app/live-embed/o9J_kkQxX78=/?autoplay=true&embedMode=view_only_without_ui')
  assert.equal(await evaluate('document.querySelector(".live-service-view[data-service=miro] iframe").getAttribute("sandbox")'),'allow-same-origin allow-scripts')
  await click('document.querySelector("[data-id=starter].bn-block .bn-inline-content")')
  await call('Input.dispatchKeyEvent',{type:'keyDown',key:'/',code:'Slash',text:'/'})
  await call('Input.dispatchKeyEvent',{type:'keyUp',key:'/',code:'Slash'})
  await new Promise(r=>setTimeout(r,100))
  await call('Input.insertText',{text:'codepen'})
  await until('Array.from(document.querySelectorAll("[role=option],[role=menuitem]")).some(e=>e.textContent.includes("CodePen"))')
  assert.ok(await evaluate('!!document.querySelector("[data-block-icon=codepen] svg.service-logo path")'), 'CodePen brand mark in menu')
  await click('Array.from(document.querySelectorAll("[role=option],[role=menuitem]")).find(e=>e.textContent.includes("CodePen"))')
  await until('!!document.querySelector("dialog[open] input")')
  await evaluate('document.querySelector("dialog[open] input").focus()')
  await call('Input.insertText',{text:'https://codepen.io/example/pen/XWJPxpZ'})
  await evaluate('document.querySelector("dialog[open] form").requestSubmit()')
  await until('!!document.querySelector(".live-service-view[data-service=codepen]")')
  assert.equal(await evaluate('!!document.querySelector(".live-service-view[data-service=codepen] iframe")'),false)
  await until('!document.querySelector("dialog[open]")')
  await new Promise(r=>setTimeout(r,200))
  await evaluate('document.querySelector(".live-service-view[data-service=codepen] button").click()')
  await until('!!document.querySelector(".live-service-view[data-service=codepen] iframe")')
  assert.equal(await evaluate('document.querySelector(".live-service-view[data-service=codepen] iframe").src'),'https://codepen.io/example/embed/XWJPxpZ?default-tab=result')
  assert.equal(await evaluate('document.querySelector(".live-service-view[data-service=codepen] iframe").getAttribute("sandbox")'),'allow-same-origin allow-scripts')
  console.log('CodePen slash menu and Miro stored block: explicit activation, canonical URLs and sandbox passed; external traffic blocked')
}finally{socket.close()}
