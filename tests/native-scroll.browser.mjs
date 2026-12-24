import assert from 'node:assert/strict'
const [vitePort='5187',cdpPort='9231']=process.argv.slice(2)
const page=(await (await fetch('http://127.0.0.1:'+cdpPort+'/json/list')).json()).find(x=>x.type==='page')
const ws=new WebSocket(page.webSocketDebuggerUrl)
await new Promise(r=>ws.onopen=r)
let id=0
function call(method,params={}) {return new Promise((resolve,reject)=>{let n=++id;const listener=e=>{const d=JSON.parse(e.data);if(d.id!==n)return;ws.removeEventListener('message',listener);d.error?reject(d.error):resolve(d.result)};ws.addEventListener('message',listener);ws.send(JSON.stringify({id:n,method,params}))})}
async function ev(expression){const r=await call('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});if(r.exceptionDetails)throw Error(r.exceptionDetails.exception?.description??r.exceptionDetails.text);return r.result.value}
const wait=ms=>new Promise(r=>setTimeout(r,ms))
async function until(expression){for(let i=0;i<80;i++){const x=await ev(expression);if(x)return x;await wait(100)} throw Error(expression)}
try {
  await call('Page.enable')
  await call('Emulation.clearDeviceMetricsOverride')
  const inject=await call('Page.addScriptToEvaluateOnNewDocument',{source:"window.inlifeWindowChrome=true;window.chrome=window.chrome||{};window.chrome.webview={postMessage:()=>{},addEventListener:()=>{},removeEventListener:()=>{}};"})
  await call('Page.navigate',{url:'http://127.0.0.1:'+vitePort+'/'})
  await until("!!document.querySelector('.native-titlebar') && !!document.querySelector('.bn-editor')")
  await ev(`(()=>{const e=document.createElement('div');e.id='layout-stress';e.style.height='1600px';e.style.width='1800px';document.querySelector('main.content').append(e)})()`)
  await wait(100)
  const before=await ev(`(()=>{const root=document.scrollingElement;const scroll=document.querySelector('.workspace-page-scroll');const bar=document.querySelector('.native-titlebar').getBoundingClientRect();const top=document.querySelector('.workspace-chrome').getBoundingClientRect();return {root:[root.scrollWidth,root.clientWidth,root.scrollHeight,root.clientHeight],bar:bar.toJSON(),top:top.toJSON(),scroll:scroll&&scroll.getBoundingClientRect().toJSON()}})()`)
  console.log('wide/tall synthetic page',before)
  assert.equal(before.root[0],before.root[1]);assert.equal(before.root[2],before.root[3]);assert.ok(before.scroll)
  await call('Input.dispatchMouseEvent',{type:'mouseWheel',x:700,y:400,deltaX:800,deltaY:450})
  await wait(250)
  const result=await ev(`(()=>{const root=document.scrollingElement,s=document.querySelector('.workspace-page-scroll');return {window:[root.scrollLeft,root.scrollTop],pane:[s.scrollLeft,s.scrollTop],top:document.querySelector('.workspace-chrome').getBoundingClientRect().top,bar:document.querySelector('.native-titlebar').getBoundingClientRect().top}})()`)
  console.log('wheel result',result)
  assert.deepEqual(result.window,[0,0]);assert.equal(result.pane[0],0);assert.ok(result.pane[1]>100);assert.equal(result.bar,before.bar.top);assert.equal(result.top,before.top.top)
  await call('Input.dispatchMouseEvent',{type:'mouseWheel',x:700,y:400,deltaX:-800,deltaY:8000});await wait(220)
  assert.deepEqual(await ev("[document.scrollingElement.scrollLeft,document.scrollingElement.scrollTop]"),[0,0])
  await ev("document.getElementById('layout-stress').remove()")
  await call('Page.removeScriptToEvaluateOnNewDocument',{identifier:inject.identifier})
  console.log('PASS native shell is fixed, only document pane scrolls')
} finally { ws.close() }
