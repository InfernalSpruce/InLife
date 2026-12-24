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
  const handler=e=>{ const data=JSON.parse(e.data);if(data.id!==request)return;ws.removeEventListener("message",handler);if(data.error)reject(data.error);else resolve(data.result) }
  ws.addEventListener("message",handler);ws.send(JSON.stringify({id:request,method,params}))
 })
}
const wait=ms=>new Promise(r=>setTimeout(r,ms))
async function evaluate(expression){
 const res=await call('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true})
 if(res.exceptionDetails)throw Error(res.exceptionDetails.exception?.description??res.exceptionDetails.text)
 return res.result.value
}
async function load(){
 await call('Page.navigate',{url:'http://127.0.0.1:'+port(vitePort)+'/tests/fixtures/editor-interactions.html'})
 for(let i=0;i<100;i++){if(await evaluate("!!document.querySelector('.bn-block[data-id=nested2] .bn-inline-content')"))return;await wait(100)}
 throw Error(await evaluate("document.body.innerText"))
}
async function mouse(type,x,y,buttons=0){await call('Input.dispatchMouseEvent',{type,x,y,button: type==='mouseMoved'?'none':'left',buttons,clickCount:1})}
async function drag(from,to){
 await mouse('mouseMoved',from.x,from.y);await mouse('mousePressed',from.x,from.y,1)
 for(let i=1;i<=12;i++){await mouse('mouseMoved',from.x+(to.x-from.x)*i/12,from.y+(to.y-from.y)*i/12,1);await wait(15)}
 await mouse('mouseReleased',to.x,to.y)
 await wait(100)
}
try{
 await call('Emulation.clearDeviceMetricsOverride')
 await call('Emulation.setTouchEmulationEnabled',{enabled:false})
 await load()
 const rects=await evaluate("Object.fromEntries(['before','parent','nested1','nested2','after'].map(id=>{const el=document.querySelector('[data-id='+id+'].bn-block .bn-inline-content'),r=document.createRange();r.selectNodeContents(el);return [id,{text:r.getBoundingClientRect().toJSON(),block:el.getBoundingClientRect().toJSON()}]}))")
 const top=rects.before.text, bottom=rects.nested2.text
 await drag({x:bottom.right+45,y:bottom.top+bottom.height/2},{x:top.left+1,y:top.top+top.height/2})
 const selection=await evaluate("({text:getSelection().toString(),whole:document.querySelectorAll('.whole-block-selected').length})")
 console.log('backward selection',selection)
 assert.equal(selection.whole,0)
 assert.match(selection.text,/Leading paragraph/)
 assert.match(selection.text,/Nested alpha/)
 assert.match(selection.text,/Nested omega/)
 const clipboard=await evaluate("(()=>{const target=document.querySelector('.bn-editor');const event=new ClipboardEvent('copy',{bubbles:true,cancelable:true,clipboardData:new DataTransfer()});target.dispatchEvent(event);return event.clipboardData.getData('text/plain')})()")
 console.log('clipboard',clipboard)
 assert.match(clipboard,/Leading paragraph/);assert.match(clipboard,/Nested omega/)
 await load(); await wait(250)
 const ranges=await evaluate("(()=>{const r=document.createRange();r.selectNodeContents(document.querySelector('[data-id=after].bn-block .bn-inline-content'));return [...r.getClientRects()].map(x=>x.toJSON())})()")
 const last=ranges.at(-1)
 await drag({x:last.right+10,y:last.top+last.height/2},{x:last.left+12,y:last.top+last.height/2})
 const one=await evaluate("({text:getSelection().toString(),whole:document.querySelectorAll('.whole-block-selected').length})")
 console.log('one line',one)
 assert.equal(one.whole,0);assert.ok(one.text.trim());assert.ok(!one.text.includes('Trailing paragraph'))
 await load(); await wait(250)
 const toggleAlignment=await evaluate("Object.fromEntries(['toggle','heading'].map(id=>{const e=document.querySelector('[data-id='+id+'].bn-block');const text=e.querySelector('.bn-inline-content'),r=document.createRange();r.selectNodeContents(text);const line=r.getClientRects()[0],arrow=e.querySelector('.bn-toggle-button svg').getBoundingClientRect();return [id,{offset:(line.top+line.bottom-arrow.top-arrow.bottom)/2,line:line.toJSON(),arrow:arrow.toJSON(),textFont:getComputedStyle(text).fontSize,textLine:getComputedStyle(text).lineHeight,buttonFont:getComputedStyle(e.querySelector('.bn-toggle-button')).fontSize}]}))")
 console.log('toggle alignment',toggleAlignment)
 assert.ok(Math.abs(toggleAlignment.toggle.offset)<5 && Math.abs(toggleAlignment.heading.offset)<5)
 const margin=await evaluate("(()=>{const root=document.querySelector('.bn-editor').getBoundingClientRect();const a=document.querySelector('[data-id=before].bn-block').getBoundingClientRect(),b=document.querySelector('[data-id=after].bn-block').getBoundingClientRect();return {x:root.left-60,a:a.top+10,b:b.top+10}})()")
 await drag({x:margin.x,y:margin.b},{x:margin.x,y:margin.a})
 const multi=await evaluate("[...document.querySelectorAll('.whole-block-selected')].map(e=>e.dataset.id)")
 console.log('margin block selection',multi)
 assert.deepEqual(multi,['before','parent','after'])
 async function clickAt(x,y,modifiers=0) {
   await call('Input.dispatchMouseEvent',{type:'mousePressed',x,y,button:'left',buttons:1,clickCount:1,modifiers})
   await call('Input.dispatchMouseEvent',{type:'mouseReleased',x,y,button:'left',buttons:0,clickCount:1,modifiers})
   await wait(150)
 }
 await clickAt(margin.x,margin.a,2)
 const toggled=await evaluate("[...document.querySelectorAll('.whole-block-selected')].map(e=>e.dataset.id)")
 assert.deepEqual(toggled,['parent','after'])
 await clickAt(margin.x,margin.b,8)
 assert.deepEqual(await evaluate("[...document.querySelectorAll('.whole-block-selected')].map(e=>e.dataset.id)"),['before','parent','after'])
 const blocksCopy=await evaluate("(()=>{const target=document.querySelector('.bn-editor');const event=new ClipboardEvent('copy',{bubbles:true,cancelable:true,clipboardData:new DataTransfer()});target.dispatchEvent(event);return JSON.parse(event.clipboardData.getData('application/x-listva-blocks+json')).map(x=>x.type)})()")
 assert.deepEqual(blocksCopy,['paragraph','bulletListItem','paragraph'])
 await drag({x:margin.x,y:margin.a},{x:margin.x,y:margin.b})
 await call('Input.dispatchKeyEvent',{type:'keyDown',key:'Escape',code:'Escape'})
 await call('Input.dispatchKeyEvent',{type:'keyUp',key:'Escape',code:'Escape'})
 assert.equal(await evaluate("document.querySelectorAll('.whole-block-selected').length"),0)
 await drag({x:margin.x,y:margin.a},{x:margin.x,y:margin.b})
 console.log('selected before drag',await evaluate("[...document.querySelectorAll('.whole-block-selected')].map(e=>e.dataset.id)"))
 const firstRow=await evaluate("document.querySelector('[data-id=before].bn-block').getBoundingClientRect().toJSON()")
 await mouse('mouseMoved',firstRow.left+25,firstRow.top+10); await wait(350)
 const grip=await evaluate("document.querySelector('.block-grip')?.dataset.blockId")
 assert.equal(grip,'before')
 const dragResult=await evaluate("(()=>{const dt=new DataTransfer(),g=document.querySelector('.block-grip'),target=document.querySelector('[data-id=heading].bn-block .bn-inline-content'),r=target.getBoundingClientRect();g.dispatchEvent(new DragEvent('dragstart',{bubbles:true,cancelable:true,dataTransfer:dt}));const init={bubbles:true,cancelable:true,dataTransfer:dt,clientX:r.left+r.width/2,clientY:r.bottom-1};target.dispatchEvent(new DragEvent('dragover',init));const marker=document.querySelector('[data-range-drop]')?.dataset.rangeDrop;const col=document.querySelector('[data-column-drop]')?.dataset.columnDrop;const types=Array.from(dt.types);target.dispatchEvent(new DragEvent('drop',init));g.dispatchEvent(new DragEvent('dragend',{bubbles:true,dataTransfer:dt}));return {marker,col,types,all:[...document.querySelectorAll('.bn-block[data-id]')].map(e=>e.dataset.id),rect:r.toJSON(),ids:[...document.querySelectorAll('.bn-editor>.bn-block-group>.bn-block-outer>.bn-block')].map(e=>e.dataset.id),children:!!document.querySelector('[data-id=parent] [data-id=nested2]')}})()")
 console.log('multiple block move',dragResult)
 assert.equal(dragResult.marker,'after')
 assert.deepEqual(dragResult.ids,['toggle','heading','before','parent','after'])
 assert.ok(dragResult.children)
 await load(); await wait(250)
 await evaluate("(()=>{const el=document.querySelector('[data-id=before].bn-block .bn-inline-content');document.querySelector('.bn-editor').focus();const r=document.createRange();r.selectNodeContents(el);r.collapse(false);getSelection().removeAllRanges();getSelection().addRange(r)})()")
 await wait(100)
 for (const [key,code] of [[':', 'Semicolon'],['s','KeyS'],['m','KeyM'],['i','KeyI'],['l','KeyL'],['e','KeyE']]) {
   await call('Input.dispatchKeyEvent',{type:'keyDown',key,code,text:key})
   await call('Input.dispatchKeyEvent',{type:'keyUp',key,code})
 }
 await wait(250)
 assert.equal(await evaluate("document.querySelector('[data-id=before].bn-block .bn-inline-content').textContent"),'Leading paragraph first line:smile')
 assert.equal(await evaluate("!!document.querySelector('.bn-suggestion-menu')"),false)
 await load(); await wait(250)
 await evaluate("(()=>{const el=document.querySelector('[data-id=before].bn-block .bn-inline-content');document.querySelector('.bn-editor').focus();const r=document.createRange();r.setStart(el.firstChild,0);r.setEnd(el.firstChild,7);getSelection().removeAllRanges();getSelection().addRange(r)})()")
 await wait(400)
 const ref=await evaluate("document.querySelector('.bn-formatting-toolbar button[aria-label=\"Создать референсную ссылку\"]')?.getBoundingClientRect().toJSON()")
 assert.ok(ref,'reference toolbar button')
 await clickAt(ref.left+ref.width/2,ref.top+ref.height/2)
 await wait(200)
 const option=await evaluate("Array.from(document.querySelectorAll('dialog[open] button')).find(e=>e.textContent.includes('Reference target'))?.getBoundingClientRect().toJSON()")
 assert.ok(option,'reference page picker')
 await clickAt(option.left+option.width/2,option.top+option.height/2)
 const link=await evaluate("(()=>{const p=document.querySelector('[data-id=before].bn-block .bn-inline-content'),a=p.querySelector('.inline-page-reference a');return {text:p.textContent,link:a?.textContent,href:a?.getAttribute('href'),icon:!!p.querySelector('.inline-page-reference svg')}})()")
 console.log('reference insertion',link)
 assert.equal(link.link,'Reference target')
 assert.equal(link.text,'Reference target paragraph first line')
 assert.equal(link.href,'#ref-target');assert.ok(link.icon)
 await call('Emulation.setDeviceMetricsOverride',{width:390,height:780,deviceScaleFactor:1,mobile:true})
 await call('Emulation.setTouchEmulationEnabled',{enabled:true,maxTouchPoints:1})
 await load()
 await evaluate("(()=>{const el=document.querySelector('[data-id=before].bn-block .bn-inline-content');el.click();const editor=document.querySelector('.bn-editor');editor.focus();const range=document.createRange();range.setStart(el.firstChild,0);range.collapse(true);getSelection().removeAllRanges();getSelection().addRange(range)})()")
 await wait(200)
 await evaluate("Object.defineProperty(visualViewport,'height',{configurable:true,get:()=>450});visualViewport.dispatchEvent(new Event('resize'))")
 await wait(400)
 const state=await evaluate("({toolbar:!!document.querySelector('.bn-mobile-formatting-toolbar'),trigger:document.querySelector('.mobile-block-type-trigger')?.getBoundingClientRect().toJSON(),active:document.activeElement?.className,viewport:visualViewport.height,body:document.body.innerText.slice(0,200)})")
 console.log('mobile toolbar',state)
 assert.ok(state.toolbar && state.trigger)
 async function tap(r){const x=r.left+r.width/2,y=r.top+r.height/2;await call('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x,y}]});await wait(50);await call('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});await wait(250)}
 await tap(state.trigger)
 const opened=await evaluate("({open:!!document.querySelector('.mobile-block-type-options:popover-open'),focus:document.activeElement?.className,options:document.querySelectorAll('.mobile-block-type-options [role=option]').length, rect:document.querySelector('.mobile-block-type-options')?.getBoundingClientRect().toJSON(),selected:document.querySelector('.mobile-block-type-options [aria-selected=false]')?.getBoundingClientRect().toJSON()})")
 console.log('popup',opened)
 assert.ok(opened.open && opened.options>2)
 assert.match(opened.focus,/bn-editor/)
 assert.ok(opened.rect.bottom<=450)
 await tap(opened.selected)
 const converted=await evaluate("({type:document.querySelector('[data-id=before].bn-block .bn-block-content')?.dataset.contentType,open:!!document.querySelector('.mobile-block-type-options:popover-open')})")
 console.log('conversion',converted)
 assert.notEqual(converted.type,'paragraph');assert.equal(converted.open,false)
 console.log('PASS editor interaction regression')
}finally{
 await call('Emulation.clearDeviceMetricsOverride')
 await call('Emulation.setTouchEmulationEnabled',{enabled:false})
 ws.close()
}
