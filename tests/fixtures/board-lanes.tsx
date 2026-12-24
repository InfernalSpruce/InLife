import { useState } from 'react'
import { createRoot } from 'react-dom/client'
import { Editor } from '../../src/Editor'
import { DatabaseTable } from '../../src/DatabaseTable'
import '@fontsource-variable/inter'
import '@blocknote/mantine/style.css'
import { DEFAULT_TABLE_VIEW, type Database, type Field, type Page, type Row } from '../../src/model'
import '../../src/styles.css'
import '../../src/mobile.css'

const group: Field = {id:'day', name:'Day', kind:'text'}
const subgroup: Field = {id:'priority', name:'Priority', kind:'select', options:['High','Low']}
const rows: Row[] = [ ...Array.from({length:7},(_,i)=>({id:'h'+i,pageId:'h'+i,cells:{day:'Day '+i,priority:'High'}})),
  {id:'l',pageId:'l',cells:{day:'Day 0',priority:'Low'}}]
const pages = new Map<string,Page>(rows.map(row=>[row.pageId,{id:row.pageId,parentId:null,title:'Record '+row.id,icon:'',blocks:[],databaseIds:[]}]))
const database:Database={id:'board', name:'Synthetic board', fields:[group,subgroup],rows,views:[
  {...DEFAULT_TABLE_VIEW,id:'board-view', name:'Board', layout:'board',boardGroup:{fieldId:'day',hideEmpty:true},boardSubgroup:{fieldId:'priority',hideEmpty:true}},
]}
const noop=()=>{}
function Fixture(){
  const [page,setPage]=useState<Page>({id:'owner',parentId:null,title:'Board fixture',icon:'',databaseIds:['board'],blocks:[
    {type:'listvaDatabase',props:{databaseId:'board'}},
  ]})
  const [theme,setTheme]=useState<'dark'|'light'>('dark')
  ;(window as any).setBoardTheme=setTheme
  return <main className="app-shell" data-theme={theme} style={{display:'block',width:'min(900px, 95vw)',margin:'12px'}}>
    <Editor page={page} scope="local" theme={theme} onChange={blocks=>setPage(old=>({...old,blocks}))} onError={console.error}
      renderDatabase={()=> <DatabaseTable database={database} databases={[database]} pages={pages} scope="local" viewId="board-view"
        selectView={noop} openPage={noop} rename={noop} updateViews={noop} copyView={noop} addRow={()=>''} renameRow={noop}
        updateTitleIcon={noop} updateTitleName={noop} addField={()=>''} recordAction={noop} trashRecords={noop} duplicateRecords={noop}
        deleteField={noop} optionActions={{} as any} removeOption={noop} updateField={noop} updateCell={noop} moveRow={noop}/>}/>
  </main>
}
createRoot(document.getElementById('root')!).render(<Fixture/>)
