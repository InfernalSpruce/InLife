import assert from 'node:assert/strict'
const [vitePort='5279',cdpPort='9480']=process.argv.slice(2)
const page=(await(await fetch('http://127.0.0.1:'+cdpPort+'/json/list')).json()).find(x=>x.type==='page')
const ws=new WebSocket(page.webSocketDebuggerUrl);await new Promise(r=>ws.onopen=r)
let id=0;function call(method,params={}){return new Promise((resolve,reject)=>{let n=++id;const listener=e=>{const d=JSON.parse(e.data);if(d.id!==n)return;ws.removeEventListener('message',listener);d.error?reject(d.error):resolve(d.result)};ws.addEventListener('message',listener);ws.send(JSON.stringify({id:n,method,params}))})}
async function ev(expression){const r=await call('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});if(r.exceptionDetails)throw Error(r.exceptionDetails.exception?.description??r.exceptionDetails.text);return r.result.value}
const wait=ms=>new Promise(r=>setTimeout(r,ms));async function until(expression){for(let i=0;i<100;i++){if(await ev(expression))return;await wait(100)}throw new Error('Missing '+expression+'\n'+await ev('document.body.innerText.slice(0,1200)'))}
async function button(label){const query=`[...document.querySelectorAll('button')].find(b=>b.textContent.trim()===${JSON.stringify(label)}&&!b.disabled)`;await until('!!('+query+')');await ev(query+'.click()')}
const imported=()=>ev('JSON.parse(document.querySelector("#imported").textContent)')
try{
 await call('Network.enable');await call('Network.setBlockedURLs',{urls:['https://*']});await call('Page.navigate',{url:'http://127.0.0.1:'+vitePort+'/tests/fixtures/buildin-transfer.html'})
 await until('!!document.querySelector("#buildin-source-label")');assert.equal(await ev('!!document.querySelector("#buildin-destination-title")'),false)
 await button('Подключить Buildin');
 await until('!!document.querySelector(".buildin-import-sources")');
 assert.equal(await ev('!!document.querySelector("#buildin-source-label")'),false);assert.equal(await ev('!!document.querySelector("#buildin-destination-title")'),false);
 await button('Прочитать выбранное');await until('!!document.querySelector("#buildin-destination-title")');
 assert.equal(await ev('!!document.querySelector("#buildin-source-label")'),false);
 assert.equal(await ev('[...document.querySelectorAll("button")].some(b=>b.textContent.trim()==="Прочитать выбранное")'),false);
 await button('Импортировать выбранное');await until('JSON.parse(document.querySelector("#imported").textContent).pages.length===3')
 const result=await imported(), owner=result.pages.find(p=>p.title==='副本 Project 中文研究笔记'), child=result.pages.find(p=>p.title==='副本 研究笔记'), record=result.pages.find(p=>p.title==='副本 Sample 记录')
 assert.ok(owner&&child&&record);assert.equal(child.parentId,owner.id);assert.equal(result.databases.length,1);assert.equal(result.databases[0].name,'中文数据库');assert.equal(result.databases[0].rows[0].pageId,record.id);assert.equal(result.databases[0].rows[0].cells.num,1.75);assert.equal(result.databases[0].rows[0].cells.priority,'High')
 assert.ok(owner.blocks.some(b=>b.type==='checkListItem'&&b.props.checked));assert.ok(owner.blocks.some(b=>b.type==='toggleListItem'&&b.children[0].content[0].text==='Вложенный абзац'));assert.ok(owner.blocks.some(b=>b.type==='table'));assert.ok(owner.blocks.some(b=>b.type==='paragraph'&&b.content.some(part=>part.type==='listvaPageLink'&&part.props.pageId===child.id)))
 await button('Новый импорт')
 await button('Подключить Buildin');await button('Прочитать выбранное');await button('Импортировать выбранное');await until('[...document.querySelectorAll("p[role=status]")].some(p=>p.textContent.includes("Импорт завершён"))')
 assert.deepEqual(await imported(),result)
 await ev('document.querySelector(".buildin-import .dialog-top button").click()');await until('document.querySelector(".bn-editor")?.innerText.includes("Форматированный заголовок")')
 console.log('PASS real import dialog, local IndexedDB, nested pages and native blocks, references, database values, intact Chinese names and repeat import')
}finally{await call('Browser.close').catch(()=>undefined);ws.close()}
