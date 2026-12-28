
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
const [port='5391',cdp='9491',out] = process.argv.slice(2)
if(out) await fs.mkdir(out,{recursive:true})
const page=(await (await fetch('http://127.0.0.1:'+cdp+'/json/list')).json()).find(x=>x.type==='page')
const ws=new WebSocket(page.webSocketDebuggerUrl)
await new Promise(r=>ws.onopen=r)
let id=0
function call(method,params={}){return new Promise((resolve,reject)=>{let n=++id;const listener=e=>{const d=JSON.parse(e.data);if(d.id!==n)return;ws.removeEventListener('message',listener);d.error?reject(d.error):resolve(d.result)};ws.addEventListener('message',listener);ws.send(JSON.stringify({id:n,method,params}))})}
async function ev(expression){const r=await call('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});if(r.exceptionDetails)throw Error(r.exceptionDetails.exception?.description??r.exceptionDetails.text);return r.result.value}
const sleep=ms=>new Promise(r=>setTimeout(r,ms))
async function until(s){for(let i=0;i<80;i++){if(await ev(s))return;await sleep(100)} throw Error('Missing '+s)}
async function click(s){await until('!!document.querySelector('+JSON.stringify(s)+')');await ev('document.querySelector('+JSON.stringify(s)+').click()')}
async function capture(name,s,allowScroll=false){
 await until('!!document.querySelector('+JSON.stringify(s)+')')
 const info=await ev(`(()=>{const e=document.querySelector(${JSON.stringify(s)}),r=e.getBoundingClientRect();return {left:r.left,right:r.right,top:r.top,bottom:r.bottom,width:innerWidth,height:innerHeight,scroll:e.scrollWidth,client:e.clientWidth,document:document.documentElement.scrollWidth}})()`)
 assert.ok(info.left>=-1&&info.right<=info.width+1,name+' horizontal position '+JSON.stringify(info))
 if(!allowScroll){assert.ok(info.scroll<=info.client+2,name+' horizontal overflow '+JSON.stringify(info));assert.ok(info.top>=-1&&info.bottom<=info.height+1,name+' vertical position '+JSON.stringify(info))}
 assert.ok(info.document<=info.width+1,name+' page horizontal overflow '+JSON.stringify(info))
 if(out){const png=await call('Page.captureScreenshot',{format:'png'});await fs.writeFile(out+'/'+name+'.png',Buffer.from(png.data,'base64'))}
}
async function closeDialog(s){
 await ev(`(()=>{const d=document.querySelector(${JSON.stringify(s)}),b=d.querySelector('button[aria-label*="Закрыть"]');if(b)b.click();else d.close()})()`)
 await until('!document.querySelector('+JSON.stringify(s)+')')
}
async function load(path){await call('Page.navigate',{url:'http://127.0.0.1:'+port+path})}
async function sidebar(open){const shown=await ev("document.querySelector('.sidebar').classList.contains('shown')");if(shown!==open)await click(open?'.mobile-toggle':'.sidebar-hide')}
try{
 await call('Network.enable');await call('Network.setBlockedURLs',{urls:['https://*']})
 for(const [width,height] of [[1280,900],[390,740],[320,520]].filter(([w])=>!process.env.INLIFE_AUDIT_WIDTH || w===Number(process.env.INLIFE_AUDIT_WIDTH))){
   await call('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:false})
   await load('/tests/fixtures/chatgpt-app.html');await until("!!document.querySelector('.workspace-settings-button')")
   for(const theme of ['light','dark']){
     if(width<680)await sidebar(true)
     await click('.workspace-settings-button')
     if(await ev('document.documentElement.dataset.theme')!==theme)await click('.theme-menu-item')
     await capture(width+'-'+theme+'-settings','#workspace-settings:popover-open')
     await ev("document.getElementById('workspace-settings').hidePopover()")
     for(const [i,s,name] of [[1,'.backup-dialog[open]','backup'],[2,'.page-export-dialog[open]','markdown'],[3,'.buildin-import[open]','buildin'],[4,'.page-export-dialog[open]','cleanup'],[5,'.chatgpt-settings-dialog[open]','ai-settings']]){
       await click('.workspace-settings-button');await ev(`document.querySelectorAll('#workspace-settings .view-menu-item')[${i}].click()`)
       await capture(width+'-'+theme+'-'+name,s)
       if(name==='backup')assert.ok(await ev("document.querySelector('.backup-dialog .dialog-top h2')?.id==='backup-title'"))
       await closeDialog(s)
     }
     await click('.space-trigger');await capture(width+'-'+theme+'-spaces','.workspace-picker[open]');await closeDialog('.workspace-picker[open]')
     await click('.trash-button');await capture(width+'-'+theme+'-trash','#workspace-trash:popover-open');await ev("document.getElementById('workspace-trash').hidePopover()")
     if(width<680)await sidebar(false)
     await click('.page-options > summary');await capture(width+'-'+theme+'-page-menu','.page-options[open] .page-settings')
     await ev("[...document.querySelectorAll('.page-settings button')].find(b=>b.textContent.includes('Экспорт страницы')).click()");await capture(width+'-'+theme+'-export','.page-export-dialog[open]');await closeDialog('.page-export-dialog[open]')
     await click('.page-options > summary');await ev("[...document.querySelectorAll('.page-settings button')].find(b=>b.textContent.includes('История страницы')).click()");await capture(width+'-'+theme+'-history','.page-history-dialog[open]');await closeDialog('.page-history-dialog[open]')
     await click('.sync-button');await capture(width+'-'+theme+'-cloud','dialog[open][aria-labelledby=cloud-title]');await closeDialog('dialog[open][aria-labelledby=cloud-title]')
     await click('.chatgpt-page-action');await capture(width+'-'+theme+'-ai-page','.chatgpt-compose-dialog[open]');await closeDialog('.chatgpt-compose-dialog[open]')
   }
   await load('/tests/fixtures/extra-views.html');await until("!!document.querySelector('[data-test-view=timeline]')")
   for(const theme of ['light','dark']){
     await ev('document.documentElement.dataset.theme='+JSON.stringify(theme))
     for(const view of ['timeline','list','gallery','feed','chart','dashboard','map','form','table','board','calendar']){
       await click('[data-test-view='+view+']');await capture(width+'-'+theme+'-'+view,'.database',true)
       if(view==='gallery')assert.equal(await ev("document.querySelectorAll('.gallery-preview').length"),0,'No empty cover placeholders when no records have a cover')
       await click('.view-settings-trigger');await capture(width+'-'+theme+'-'+view+'-settings','.view-settings-dialog[open]')
       assert.ok(await ev("(()=>{const n=document.querySelector('.view-config-tabs');return n.scrollWidth<=n.clientWidth+2})()"),'Settings tabs fit')
       if(['table','board','timeline'].includes(view)){
         for(const name of ['Поля','Фильтр','Сортировка','Группы','Подгруппы']){
           const selector='.view-config-tabs button[aria-label="'+name+'"]'
           if(await ev('!!document.querySelector('+JSON.stringify(selector)+')')){await click(selector);await capture(width+'-'+theme+'-'+view+'-'+name,'.view-settings-dialog[open]')}
         }
       }
       await closeDialog('.view-settings-dialog[open]')
     }
   }
   console.log(width+'px: workspace menus, page dialogs and 11 database modes passed')
 }
} finally { ws.close() }

