import assert from 'node:assert/strict'
const [vitePort='5191',cdpPort='9236']=process.argv.slice(2)
const page=(await (await fetch('http://127.0.0.1:'+cdpPort+'/json/list')).json()).find(x=>x.type==='page')
const ws=new WebSocket(page.webSocketDebuggerUrl)
await new Promise(r=>ws.onopen=r)
let id=0
function call(method,params={}) {return new Promise((resolve,reject)=>{let n=++id;const listener=e=>{const d=JSON.parse(e.data);if(d.id!==n)return;ws.removeEventListener('message',listener);d.error?reject(d.error):resolve(d.result)};ws.addEventListener('message',listener);ws.send(JSON.stringify({id:n,method,params}))})}
async function ev(expression){const r=await call('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});if(r.exceptionDetails)throw Error(r.exceptionDetails.exception?.description??r.exceptionDetails.text);return r.result.value}
const wait=ms=>new Promise(r=>setTimeout(r,ms))
async function until(expression){for(let i=0;i<80;i++){const x=await ev(expression);if(x)return x;await wait(100)} throw Error(expression)}
async function load(path){await call('Page.navigate',{url:'http://127.0.0.1:'+vitePort+path})}

async function click(selector){await until('!!document.querySelector('+JSON.stringify(selector)+')'); const p=await ev('(()=>{const r=document.querySelector('+JSON.stringify(selector)+').getBoundingClientRect();return [r.x+r.width/2,r.y+r.height/2]})()'); for(const type of ['mousePressed','mouseReleased'])await call('Input.dispatchMouseEvent',{type,x:p[0],y:p[1],button:'left',clickCount:1})}
async function key(key,code=key){for(const type of ['keyDown','keyUp'])await call('Input.dispatchKeyEvent',{type,key,code,windowsVirtualKeyCode:key==='Escape'?27:key==='Enter'?13:key===' '?32:9, nativeVirtualKeyCode:key==='Escape'?27:key==='Enter'?13:key===' '?32:9, text:type==='keyDown'&&key==='Enter'?'\r':undefined})}
async function anchored(selector){
  await until("!!document.querySelector('.anchored-icon-picker:popover-open .emoji-option')")
  await wait(180)
  const metrics=await ev('(()=>{const a=document.querySelector('+JSON.stringify(selector)+').getBoundingClientRect(),p=document.querySelector(".anchored-icon-picker:popover-open").getBoundingClientRect();return {a:a.toJSON(),p:p.toJSON(),width:innerWidth,height:innerHeight}})()')
  console.log(metrics)
  assert.ok(metrics.p.x>=0&&metrics.p.right<=metrics.width+1&&metrics.p.y>=0&&metrics.p.bottom<=metrics.height+1)
  assert.ok(Math.abs(metrics.p.top-metrics.a.bottom)<=8||Math.abs(metrics.p.bottom-metrics.a.top)<=8)
  assert.ok(metrics.a.left>=metrics.p.left-1&&metrics.a.left<=metrics.p.right)
}
try{
 await call('Page.enable'); await call('Network.enable'); await call('Network.setBlockedURLs',{urls:['https://*']})
 await load('/tests/fixtures/database-settings.html')
 await until("!!document.querySelector('.database .column-title')")
 const fonts=await ev("[getComputedStyle(document.querySelector('.bn-editor')).fontFamily,getComputedStyle(document.querySelector('.database .column-title')).fontFamily]")
 assert.equal(fonts[0],fonts[1])
 for(const theme of ['light','dark']){
   await ev('document.documentElement.dataset.theme='+JSON.stringify(theme))
   await click('.column-settings-cell:nth-child(3) .column-title')
   await until("!!document.querySelector('.new-field-popover:popover-open .field-name-icon')")
   assert.equal(await ev("document.querySelector('.new-field-popover:popover-open .field-menu-heading button:not(.field-name-icon)')"),null)
   const left=await ev("document.querySelector('.new-field-popover:popover-open .field-name-icon').getBoundingClientRect().right<=document.querySelector('.new-field-popover:popover-open input').getBoundingClientRect().left")
   assert.equal(left,true)
   await click('.new-field-popover:popover-open .field-name-icon')
   await anchored('.new-field-popover:popover-open .field-name-icon')
   await key('Escape')
   await until("!document.querySelector('.anchored-icon-picker:popover-open')")
   assert.ok(await ev("!!document.querySelector('.new-field-popover:popover-open')"))
   await click('.new-field-popover:popover-open .field-name-icon')
   await anchored('.new-field-popover:popover-open .field-name-icon')
   await ev("(()=>{document.querySelector('.anchored-icon-picker:popover-open').hidePopover(); document.querySelector('.new-field-popover:popover-open .field-name-icon').click()})()")
   await anchored('.new-field-popover:popover-open .field-name-icon')
   await click('.anchored-icon-picker:popover-open .emoji-option')
   await until("!document.querySelector('.anchored-icon-picker:popover-open')")
   assert.ok(JSON.parse(await ev("document.querySelector('#icons').textContent"))[0])
   await key('Escape')
   await until("!document.querySelector('.new-field-popover:popover-open')")
   await click('.view-settings-trigger')
   await until("!!document.querySelector('.view-settings-dialog[open]')")
   const style=await ev("(()=>{const h=document.querySelector('.view-display-settings h3'),l=document.querySelector('.view-display-settings .settings-line'),i=document.querySelector('.view-name-icon'),a=document.querySelector('.view-settings-actions'),b=a.querySelector('button');return [parseFloat(getComputedStyle(h).fontSize),parseFloat(getComputedStyle(l).fontSize),parseFloat(getComputedStyle(i).fontSize),getComputedStyle(a).borderTopWidth,b.getBoundingClientRect().left-l.getBoundingClientRect().left]})()")
   assert.ok(style[0]>style[1]);assert.equal(style[1],style[2]);assert.equal(style[3],'1px');assert.ok(Math.abs(style[4])<2)
   await ev("document.querySelector('.view-name-icon .field-icon-button').focus()")
   await key(' ','Space')

   await anchored('.view-name-icon .field-icon-button')
   await click('.anchored-icon-picker:popover-open .emoji-option')
   await until("!document.querySelector('.anchored-icon-picker:popover-open')")
   assert.ok(JSON.parse(await ev("document.querySelector('#icons').textContent"))[1])
   assert.ok(await ev("!!document.querySelector('.view-settings-dialog[open]')"))
   await key('Escape')
   await until("!document.querySelector('.view-settings-dialog[open]')")
 }
 await click('.column-settings-cell:nth-child(3) .column-title')
 await click('.new-field-popover:popover-open .field-configure')
 await until("!!document.querySelector('.field-detail-name-row .field-name-icon')")
 await click('.field-detail-name-row .field-name-icon')
 await anchored('.field-detail-name-row .field-name-icon')
 await key('Escape')
 await until("!document.querySelector('.anchored-icon-picker:popover-open')")
 await key('Escape')
 await until("!document.querySelector('.view-settings-dialog[open]')")
 await call('Emulation.setDeviceMetricsOverride',{width:435,height:560,deviceScaleFactor:1,mobile:false})
 await click('.view-settings-trigger')
 await click('.view-name-icon .field-icon-button')
 await anchored('.view-name-icon .field-icon-button')
 console.log('Database settings: font, light/dark, anchors, keyboard, detailed property and narrow viewport passed')
}finally{await call('Browser.close').catch(()=>{});ws.close()}
