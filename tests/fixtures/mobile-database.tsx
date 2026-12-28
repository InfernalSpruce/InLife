import { useState } from 'react'
import { createRoot } from 'react-dom/client'
import { Editor } from '../../src/Editor'
import { DatabaseTable } from '../../src/DatabaseTable'
import { RecordPreview } from '../../src/RecordPreview'
import type { Cell, Database, Field, Page } from '../../src/model'
import '@fontsource-variable/inter'
import '@blocknote/mantine/style.css'
import '../../src/styles.css'
import '../../src/mobile.css'

const noop=()=>{}
const fields: Field[] = [
  {id:'status',name:'Приоритет',kind:'select',options:['Высокий','Низкий']},
  {id:'tags',name:'Категория',kind:'multi-select',options:['Работа','Личное']},
]
const initialPage: Page = {id:'owner',parentId:null,title:'Fixture',icon:'',databaseIds:['db'],blocks:[
  {id:'before',type:'paragraph',content:'Leading paragraph'},
  {id:'db-block',type:'listvaDatabase',props:{ databaseId:'db' }},
  {id:'after',type:'paragraph',content:'Trailing paragraph'},
]}
const record: Page = {id:'record',parentId:null,title:'Test record',icon:'file',databaseIds:[],blocks:[]}
const pages=new Map([[record.id, record]])
function Fixture(){
  const [page,setPage]=useState(initialPage)
  const [theme,setTheme]=useState<'dark'|'light'>('dark')
  const [view,setView]=useState('v1')
  const [preview,setPreview]=useState(false)
  const [action,setAction]=useState('')
  const [database,setDatabase]=useState<Database>({
    id:'db',name:'Calendar fixture',fields,
    rows:[{id:'row',pageId:'record',cells:{status:'Высокий',tags:['Работа']}}],
    views:['Месяц','Неделя','День','Приоритет','Очень длинное название'].map((name,index)=>({
      id:'v'+(index+1),name,layout:'board',boardGroup:{fieldId:'status',hideEmpty:true},cardPreview:'none',
    }))
  })
  function updateCell(fieldId: string, value: Cell){
    setDatabase(old=>({...old,rows:old.rows.map(row=>({...row,cells:{...row.cells,[fieldId]:value}}))}))
  }
  const opts={change:noop,remove:noop,reorder:noop}
  return <main className="app-shell" style={{display:'block'}} data-theme={theme}>
    <div className="main-shell"><div className="content" style={{maxWidth:720,margin:'0 auto'}}>
      <button id="long-view" onClick={()=>setDatabase(old=>({...old,views:old.views?.map(v=>v.id==="v1"?{...v,name:v.name==="Very long first view name"?"Месяц":"Very long first view name"}:v)}))}>Long tab</button><button id="theme" onClick={()=>setTheme(theme==='dark'?'light':'dark')}>Theme</button>
      <Editor page={page} scope="local" theme={theme} onChange={blocks=>setPage(old=>({...old,blocks}))} onError={console.error}
        renderDatabase={()=> <DatabaseTable database={database} databases={[database]} pages={pages} scope="local" viewId={view}
          selectView={setView} openPage={()=>setPreview(true)} rename={noop} updateViews={update=>setDatabase(old=>({...old,views:update(old.views)}))}
          copyView={noop} addRow={()=>''} renameRow={noop} updateTitleIcon={noop} updateTitleName={noop} addField={()=>''} recordAction={(row,action)=>setAction(action+':'+row.pageId)}
          trashRecords={noop} duplicateRecords={noop} deleteField={noop} optionActions={opts} removeOption={noop} updateField={noop}
          updateCell={(_,field,value)=>updateCell(field.id,value)} moveRow={noop}/>}/>
      <output id="action">{action}</output>
      <output id="data">{JSON.stringify({view,cells:database.rows[0].cells})}</output>
      {preview && <RecordPreview page={record} row={database.rows[0]} fields={fields} hiddenIds={[]} scope="local" theme={theme} mode="center"
        context={{row:database.rows[0],page:record,fields,databases:[database],pages,scope:'local'}}
        close={()=>setPreview(false)} navigate={noop} updatePage={noop} updateCell={updateCell} optionActions={opts} resize={null} editorProps={{}}/>}
    </div></div>
  </main>
}
createRoot(document.getElementById('root')!).render(<Fixture/>)
