import assert from 'node:assert/strict'
const [vitePort='5219',cdpPort='9322']=process.argv.slice(2)
const origin='http://127.0.0.1:'+vitePort
const targetList=async()=>await (await fetch('http://127.0.0.1:'+cdpPort+'/json/list')).json()
async function connect(target) {
 const ws=new WebSocket(target.webSocketDebuggerUrl)
 await new Promise(resolve=>ws.onopen=resolve)
 let id=0
 function call(method,params={}) {return new Promise((resolve,reject)=>{let n=++id;const listener=e=>{const d=JSON.parse(e.data);if(d.id!==n)return;ws.removeEventListener('message',listener);d.error?reject(d.error):resolve(d.result)};ws.addEventListener('message',listener);ws.send(JSON.stringify({id:n,method,params}))})}
 async function ev(expression){const r=await call('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});if(r.exceptionDetails)throw Error(r.exceptionDetails.exception?.description??r.exceptionDetails.text);return r.result.value}
 return {ws,call,ev}
}
const wait=ms=>new Promise(r=>setTimeout(r,ms))
async function load(tab) {
 await tab.call('Network.enable');await tab.call('Network.setBlockedURLs',{urls:['https://*']})
 await tab.call('Page.navigate',{url:origin+'/tests/fixtures/storage-audit.html'})
 for (let i=0;i<80;i++){if(await tab.ev("location.pathname==='/tests/fixtures/storage-audit.html' && document.readyState==='complete'"))break;await wait(100)}
 await tab.ev("(async()=>{window.auditStorage=await import('/src/storage.ts');return true})()")
}
const page=(id,title)=>({id,title,parentId:null,icon:'',databaseIds:[],blocks:[]})
const base={data:{schema:1,pages:[page('p1','Alpha'),page('p2','Beta')],databases:[]},revision:null,dirty:false,localWriteId:'base'}
const changed=(snapshot,id,title)=>({...snapshot,data:{...snapshot.data,pages:snapshot.data.pages.map(p=>p.id===id?{...p,title}:p)}})
const read=(tab,key)=>tab.ev(`auditStorage.readLocal('workspaces',${JSON.stringify(key)})`)
const write=(tab,key,value)=>tab.ev(`auditStorage.writeLocal('workspaces',${JSON.stringify(key)},${JSON.stringify(value)})`)
const commit=(tab,key,proposed,baseline,recovery)=>tab.ev(`auditStorage.commitLocalWorkspace(${JSON.stringify(key)},${JSON.stringify(proposed)},${JSON.stringify(baseline)},${JSON.stringify(recovery)})`)
const dirty=(snapshot)=>({...snapshot,dirty:true,revision:1,cloudBase:base.data})
const pending=(writer)=>({scope:'audit-owner',spaceId:'main',recovery:{key:'audit-cloud:history',writer}})
const cloudWrite=(tab,snapshot,writer)=>tab.ev(`auditStorage.writeWorkspaceSnapshot('audit-cloud',${JSON.stringify(snapshot)},${JSON.stringify(pending(writer))})`)
const a=await connect((await targetList()).find(t=>t.type==='page'))
let b
try {
 await load(a)
 const {targetId}=await a.call('Target.createTarget',{url:'about:blank'})
 let second
 for(let i=0;i<30;i++){second=(await targetList()).find(t=>t.id===targetId);if(second)break;await wait(100)}
 assert.ok(second,'second target exists')
 b=await connect(second);await load(b)
 await write(a,'audit-avatars',{original:'icon:home'})
 await Promise.all([a.ev("auditStorage.updateWorkspaceValue('audit-avatars', previous=>({...previous,one:'icon:star'}))"),b.ev("auditStorage.updateWorkspaceValue('audit-avatars', previous=>({...previous,two:'icon:folder'}))")])
 assert.deepEqual(await read(a,'audit-avatars'),{original:'icon:home',one:'icon:star',two:'icon:folder'})
 await write(a,'audit-local',base)
 const localResults=await Promise.all([commit(a,'audit-local',changed(base,'p1','Alpha left'),base,'audit-local:history'),commit(b,'audit-local',changed(base,'p2','Beta right'),base,'audit-local:history')])
 assert.ok(localResults.every(result=>!result.conflict));const merged=await read(a,'audit-local')
 assert.deepEqual(merged.data.pages.map(p=>p.title),['Alpha left','Beta right']);assert.equal(await read(b,'audit-local:history'),undefined)
 const concurrent=await Promise.all([commit(a,'audit-local',changed(merged,'p1','Completely new one'),merged,'audit-local:history'),commit(b,'audit-local',changed(merged,'p1','Different text two'),merged,'audit-local:history')])
 assert.equal(concurrent.filter(x=>x.conflict).length,1)
 const saved=await read(a,'audit-local'), copies=await read(b,'audit-local:history')
 const storedTitle=saved.data.pages[0].title,recovered=copies.at(-1).data.pages[0].title
 assert.deepEqual(new Set([storedTitle,recovered]),new Set(['Completely new one','Different text two']))
 assert.equal(saved.data.pages[1].title,'Beta right')
 const first=dirty(changed(base,'p1','Cloud first'))
 await cloudWrite(a,first,'writer-a')
 assert.deepEqual(await a.ev("auditStorage.readPendingSyncSpaces('audit-owner')"),['main'])
 await cloudWrite(b,{...base,revision:2},'writer-b')
 assert.equal((await read(b,'audit-cloud')).data.pages[0].title,'Cloud first')
 assert.ok((await read(b,'audit-cloud')).dirty)
 await cloudWrite(b,dirty(changed(base,'p2','Cloud second')),'writer-b')
 const retained=await read(a,'audit-cloud:history'),current=await read(a,'audit-cloud')
 assert.equal(retained.at(-1).data.pages[0].title,'Cloud first');assert.ok(retained.at(-1).queued.id)
 assert.equal(current.data.pages[1].title,'Cloud second')
 assert.deepEqual(await b.ev("auditStorage.readPendingSyncSpaces('audit-owner')"),['main'])
 const reconciled=await a.ev("(async()=>{const {reconcileQueuedDrafts}=await import('/src/workspaceRecovery.ts');const current=await auditStorage.readLocal('workspaces','audit-cloud');const history=await auditStorage.readLocal('workspaces','audit-cloud:history');return reconcileQueuedDrafts(current.data,history).data})()")
 assert.deepEqual(reconciled.pages.map(p=>p.title),['Cloud first','Cloud second'])
 await cloudWrite(b,{...current,data:reconciled,dirty:false,revision:3},'writer-b')
 assert.deepEqual(await a.ev("auditStorage.readPendingSyncSpaces('audit-owner')"),[])
 await a.call('Page.reload',{ignoreCache:true});await wait(300);await load(a)
 assert.deepEqual((await read(a,'audit-cloud')).data.pages.map(p=>p.title),['Cloud first','Cloud second'])
 assert.equal((await read(a,'audit-local')).data.pages[1].title,'Beta right')
 const backup=await a.ev(`(async()=>{
   const {exportBackup,inspectBackup,restoreBackup}=await import('/src/workspaceBackup.ts')
   const image=await auditStorage.uploadFile('local',new File(['fixture-image'],'sample.png',{type:'image/png'}))
   const hash='c'.repeat(64),pdf='listva-chunks:'+hash+':2:application%2Fpdf'
   await auditStorage.writeLocal('attachments','buildin-'+hash+'-0',new Blob(['PDF first'],{type:'application/pdf'}))
   await auditStorage.writeLocal('attachments','buildin-'+hash+'-1',new Blob([' PDF second'],{type:'application/pdf'}))
   const document={schema:1,pages:[{id:'root',title:'Backup fixture',icon:'image:'+image,cover:image,parentId:null,databaseIds:['db'],blocks:[{type:'file',props:{url:pdf,name:'sample.pdf'}}]},
     {id:'child',title:'Child fixture',icon:'file',parentId:'root',databaseIds:[],blocks:[{type:'paragraph',content:'Fixture body'}]}],databases:[{id:'db',name:'Backup records',fields:[{id:'files',name:'Files',kind:'files'},{id:'relation',name:'Relation',kind:'relation',targetDatabaseId:'db'}],rows:[{id:'record',pageId:'child',cells:{files:[JSON.stringify({name:'sample.pdf',source:pdf})],relation:['child']}}]}]}
   await auditStorage.writeLocal('workspaces','audit-backup-original',{data:document,revision:null,dirty:false})
   const chunks=[],signal=AbortSignal.timeout(20000),writer=new WritableStream({write(bytes){chunks.push(bytes.slice())}}).getWriter()
   const manifest=await exportBackup(document,'local',writer,()=>{},signal)
   const file=new File(chunks,'synthetic.zip'),parsed=await inspectBackup(file,signal)
   const [first,second]=await Promise.all([restoreBackup(parsed,()=>{},signal),restoreBackup(parsed,()=>{},signal)])
   const original=await auditStorage.readLocal('workspaces','audit-backup-original'),copy=await auditStorage.readLocal('workspaces',first.id)
   const pages=copy.data.pages,record=copy.data.databases[0].rows[0],imageRef=pages[0].cover,pdfRef=pages[0].blocks[0].props.url
   const imageData=await auditStorage.attachmentParts(first.id,imageRef).read(0,signal),pdfData=await auditStorage.attachmentParts(first.id,pdfRef).read(0,signal)
   const index=await auditStorage.listRestoredCopies()
   return {first:first.id,second:second.id,attachmentCount:manifest.attachments.length,unchanged:JSON.stringify(original.data)===JSON.stringify(document),sameImage:pages[0].icon==='image:'+imageRef,remappedImage:imageRef!==image,remappedPdf:pdfRef!==pdf&&JSON.parse(record.cells.files[0]).source===pdfRef,relation:record.cells.relation,child:pages[1].parentId,image:await imageData.text(),pdf:await pdfData.text(),index:index.map(x=>x.id),imageRef,pdfRef}
 })()`)
 assert.equal(backup.attachmentCount,2)
 assert.ok(backup.unchanged&&backup.sameImage&&backup.remappedImage&&backup.remappedPdf)
 assert.deepEqual(backup.relation,['child']);assert.equal(backup.child,'root')
 assert.equal(backup.image,'fixture-image');assert.equal(backup.pdf,'PDF first PDF second')
 assert.ok(backup.index.includes(backup.first)&&backup.index.includes(backup.second))
 await a.call('Page.reload',{ignoreCache:true});await wait(300);await load(a)
 assert.equal((await read(a,backup.first)).data.pages[0].title,'Backup fixture')
 assert.equal(await a.ev(`(async()=>await (await auditStorage.attachmentParts(${JSON.stringify(backup.first)},${JSON.stringify(backup.pdfRef)}).read(0)).text())()`),'PDF first PDF second')
 console.log('PASS real IndexedDB backup: duplicate attachment deduplicated, chunked PDF restored, relation and nesting preserved, parallel copies indexed, reload verified')
 console.log('PASS real two-tab IndexedDB: independent changes merged; conflicting draft retained; clean refresh protected pending draft; offline queue reconciled; reload preserved data')
} finally {b?.ws.close();await a.call('Browser.close').catch(()=>undefined);a.ws.close()}
