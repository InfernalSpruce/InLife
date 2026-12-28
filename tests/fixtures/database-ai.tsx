import { useState } from 'react'
import { createRoot } from 'react-dom/client'
import { DatabaseTable } from '../../src/DatabaseTable'
import { changeRecordBatch } from '../../src/recordBatch'
import { DEFAULT_TABLE_VIEW, type Page, type Workspace } from '../../src/model'
import '@fontsource-variable/inter'
import '@blocknote/mantine/style.css'
import '../../src/styles.css'
import '../../src/mobile.css'
const noop=()=>{}
const page=(id:string,title:string):Page=>({id,title,parentId:null,icon:'',databaseIds:[],blocks:[]})
function Fixture(){
 const [workspace,setWorkspace]=useState<Workspace>({schema:1,pages:[page('p1','Alpha'),page('p2','Beta'),page('p3','PRIVATE OTHER DB')],databases:[
 {id:'db',name:'Synthetic',fields:[{id:'text',name:'Text',kind:'text'},{id:'num',name:'Number',kind:'number'},{id:'secret',name:'Hidden',kind:'text'},{id:'date',name:'Date',kind:'date'},{id:'choice',name:'Choice',kind:'select',options:['Ready','Later']}],rows:[{id:'one',pageId:'p1',cells:{text:'old',num:1,secret:'PRIVATE HIDDEN',date:'2026-12-25T10:20:00+03:00|2026-12-27T13:45:00+03:00',choice:'Ready'}},{id:'two',pageId:'p2',cells:{text:'other',num:2}}],views:[{...DEFAULT_TABLE_VIEW,id:'view',hiddenFieldIds:['secret']}]},
 {id:'other',name:'Other',fields:[],rows:[{id:'three',pageId:'p3',cells:{}}]}]})
 const db=workspace.databases[0]
 const update=(fn:(d:typeof db)=>typeof db)=>setWorkspace(w=>({...w,databases:[fn(w.databases[0]),w.databases[1]]}))
 return <main className="app-shell" style={{display:'block',padding:40}}>
 <div className="notes-editor" contentEditable suppressContentEditableWarning><div contentEditable={false}><DatabaseTable database={db} databases={workspace.databases} pages={new Map(workspace.pages.map(p=>[p.id,p]))} scope="local" viewId="view" selectView={noop} openPage={noop} rename={noop}
 updateViews={fn=>update(d=>({...d,views:fn(d.views)}))} copyView={noop}
 addRow={(cells,title)=>{setWorkspace(w=>({...w,pages:[...w.pages,page('new',title??'')],databases:[{...w.databases[0],rows:[...w.databases[0].rows,{id:'newrow',pageId:'new',cells:cells??{}}]},w.databases[1]]}));return 'new'}}
 renameRow={(id,title)=>setWorkspace(w=>({...w,pages:w.pages.map(p=>p.id===id?{...p,title}:p)}))} updateTitleIcon={noop} updateTitleName={noop} addField={(name,kind)=>{const id=crypto.randomUUID();update(d=>({...d,fields:[...d.fields,{id,name,kind}]}));return id}} recordAction={noop} trashRecords={noop} duplicateRecords={noop} deleteField={noop} optionActions={{} as any} removeOption={noop} updateField={(id,fn)=>update(d=>({...d,fields:d.fields.map(f=>f.id===id?fn(f):f)}))} updateCell={noop} moveRow={noop}
 commitBatch={batch=>{setWorkspace(w=>changeRecordBatch(w,'db',batch,false).workspace);return batch.changes}}/></div></div>
 <button id="limit" onClick={()=>update(d=>({...d,views:d.views?.map(v=>({...v,limit:v.limit?undefined:1}))}))}>Toggle view limit</button><button id="hide-group" onClick={()=>update(d=>({...d,views:d.views?.map(v=>({...v,boardGroup:v.boardGroup?undefined:{fieldId:'choice',hiddenKeys:['Ready']}}))}))}>Hide group</button><button id="large" onClick={()=>setWorkspace(w=>({...w,pages:[...w.pages,...Array.from({length:1001},(_,i)=>page('large'+i,'PRIVATE ROW '+i))],databases:[{...w.databases[0],rows:[...w.databases[0].rows,...Array.from({length:1001},(_,i)=>({id:'large'+i,pageId:'large'+i,cells:{num:10}}))]},w.databases[1]]}))}>Large dataset</button><button id="mutate"  onClick={()=>update(d=>({...d,rows:d.rows.map(r=>r.id==='one'?{...r,cells:{...r.cells,text:'changed'}}:r)}))}>External update</button><output id="data">{JSON.stringify(db)}</output><output id="titles">{JSON.stringify(workspace.pages.map(p=>p.title))}</output>
 </main>
}
createRoot(document.getElementById('root')!).render(<Fixture/>)
