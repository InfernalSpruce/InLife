import assert from 'node:assert/strict'
const [vitePort='5192',cdpPort='9237']=process.argv.slice(2)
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
async function until(expression){for(let i=0;i<160;i++){if(await evaluate(expression))return;await wait(100)}throw Error('Missing '+expression+'\n'+await evaluate('document.body.innerText'))}

const click=selector=>evaluate('document.querySelector('+JSON.stringify(selector)+').click()')
async function edit(){
 await click('.space-trigger')
 await until("!!document.querySelector('.workspace-picker[open] .space-list li')")
 await until("!!document.querySelector('.space-list li .icon-button:not(:disabled)')")
 await click('.space-list li .icon-button:not(:disabled)')
 await until("!!document.querySelector('.space-avatar-button')")
}
async function chooseAvatar(){
 await click('.space-avatar-button')
 await until("!!document.querySelector('.anchored-icon-picker:popover-open .emoji-option')")
}
async function save(){
 await click('.space-form-actions .primary')
 await until("!document.querySelector('.space-edit')")
}
async function closeSpaces(){
 await click('.workspace-picker .dialog-top button')
 await until("!document.querySelector('.workspace-picker')")
}
async function load(){
 await call('Page.navigate',{url:'http://127.0.0.1:'+vitePort+'/tests/fixtures/chatgpt-app.html'})
 await until("!!document.querySelector('.space-trigger')")
}
try{
 await call('Runtime.enable')
 ws.addEventListener('message', e=>{const x=JSON.parse(e.data);if(x.method==='Runtime.exceptionThrown')console.log(x.params.exceptionDetails.exception?.description??x.params.exceptionDetails.text)})
 await call('Network.enable')
 await call('Network.setBlockedURLs',{urls:['https://*']})
 await load()
 // Isolated browser profile, synthetic workspace only.
 for(const theme of ['light','dark']){
   await click('.workspace-settings-button')
   await until("document.getElementById('workspace-settings').matches(':popover-open')")
   if(theme==='dark') await click('#workspace-settings .theme-menu-item')
   const style=await evaluate("(()=>{const m=document.querySelector('#workspace-settings .view-menu-item'),s=getComputedStyle(m),b=document.querySelector('.space-trigger'),n=document.querySelector('.topbar .button');return [s.fontFamily,s.fontSize,getComputedStyle(b).fontFamily,getComputedStyle(n).fontFamily]})()")
   assert.equal(style[0],style[2]);assert.equal(style[0],style[3]);assert.equal(style[1],'13px')
   await evaluate("Array.from(document.querySelectorAll('#workspace-settings button')).find(b=>b.textContent.trim()==='ChatGPT').click()")
   await until("!!document.querySelector('.chatgpt-settings-dialog[open] .chatgpt-actions button')")
   assert.ok(await evaluate("Array.from(document.querySelectorAll('.chatgpt-settings-dialog .chatgpt-actions button')).every(b=>b.classList.contains('button')&&b.classList.contains('small'))"))
   await click('.chatgpt-settings-dialog .dialog-top button')
   await until("!document.querySelector('.chatgpt-settings-dialog')")
   await edit()
   const form=await evaluate("(()=>{const a=document.querySelector('#space-name').getBoundingClientRect(),b=document.querySelector('.space-form-actions .primary').getBoundingClientRect();return [a.bottom,b.top,a.width,document.querySelector('.space-form').clientWidth]})()")
   assert.ok(form[1]>form[0]&&form[2]<=form[3]+1)
   if(theme==='light') await evaluate("(()=>{const n=document.querySelector('#space-name');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(n,'Synthetic workspace'); n.dispatchEvent(new Event('input',{bubbles:true}))})()")
   await chooseAvatar()
   await click('.anchored-icon-picker:popover-open .emoji-option')
   await until("!document.querySelector('.anchored-icon-picker:popover-open')")
   await save()
   assert.ok(await evaluate("!!document.querySelector('.space-avatar-brand .asset-emoji')"))
   await closeSpaces()
 }
 await edit()
 await chooseAvatar()
 await evaluate("document.querySelectorAll('.anchored-icon-picker:popover-open .media-tabs button')[2].click()")
 await until("!!document.querySelector('.anchored-icon-picker:popover-open input[type=file]')")
 await evaluate("(()=>{const input=document.querySelector('.anchored-icon-picker:popover-open input[type=file]'),bytes=Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZsAAAAASUVORK5CYII='),v=>v.charCodeAt(0)),dt=new DataTransfer();dt.items.add(new File([bytes],'avatar.png',{type:'image/png'}));input.files=dt.files;input.dispatchEvent(new Event('change',{bubbles:true}))})()")
 await until("!document.querySelector('.anchored-icon-picker:popover-open')")
 await save()
 await until("document.querySelector('.space-avatar-brand .asset-icon img')?.naturalWidth>0")
 await closeSpaces()
 await load()
 await until("document.querySelector('.space-avatar-brand .asset-icon img')?.naturalWidth>0")
 await until("document.querySelector('.space-trigger small')?.textContent==='Synthetic workspace'")
 await call('Emulation.setDeviceMetricsOverride',{width:435,height:750,deviceScaleFactor:1,mobile:false})
 await click('.mobile-toggle')
 await edit()
 assert.ok(await evaluate("(()=>{const d=document.querySelector('.workspace-picker'),a=document.querySelector('#space-name').getBoundingClientRect(),b=document.querySelector('.space-form-actions .primary').getBoundingClientRect();return d.scrollWidth<=d.clientWidth+1&&a.bottom<b.top&&a.right<=innerWidth})()"))
 await chooseAvatar()
 await evaluate("Array.from(document.querySelectorAll('.anchored-icon-picker:popover-open button')).find(b=>b.textContent.includes('Сбросить иконку')).click()")
 await until("!document.querySelector('.anchored-icon-picker:popover-open')")
 await save()
 await until("document.querySelector('.space-avatar-brand img')?.src.endsWith('/inlife-mark.svg')")
 await closeSpaces()
 await load()
 await until("document.querySelector('.space-avatar-brand img')?.src.endsWith('/inlife-mark.svg')")
 console.log('Unified font, button styles, light/dark, avatar emoji/photo persistence, reset and narrow layout passed')
}finally{await call('Browser.close').catch(()=>{});ws.close()}
