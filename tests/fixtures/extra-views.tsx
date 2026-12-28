import { useState } from 'react'
import { createRoot } from 'react-dom/client'
import { DatabaseTable } from '../../src/DatabaseTable'
import { type Database, type Page, type ViewLayout } from '../../src/model'
import '@fontsource-variable/inter'
import '@blocknote/mantine/style.css'
import '../../src/styles.css'
import '../../src/mobile.css'

const noop = () => {}
const layouts: ViewLayout[] = ['timeline','list','gallery','feed','chart','dashboard','map','form','table','board','calendar']
const fields: Database['fields'] = [
  {id:'start',name:'Start date',kind:'date'}, {id:'end',name:'End date',kind:'date'},
  {id:'status',name:'Status',kind:'select',options:['Ready','Active']},
  {id:'metric',name:'Budget',kind:'number'}, {id:'location',name:'Coordinates',kind:'place'},
  ...Array.from({length:10},(_,i)=>({id:'extra'+i,name:'Extra '+i,kind:'text' as const})),
]
const rows: Database['rows'] = [
  {id:'r1',pageId:'p1',cells:{start:'2026-12-01|2026-12-11',status:'Active',metric:8,location:'55,49'}},
  {id:'r2',pageId:'p2',cells:{start:'2026-12-23',end:'2027-01-03',status:'Ready',metric:4}},
  {id:'r3',pageId:'p3',cells:{status:'Ready',metric:0}},
]
const pages = new Map<string,Page>(rows.map((row,i)=>[row.pageId,{id:row.pageId,title:'Task '+(i+1),icon:'file',databaseIds:[],blocks:[{type:'paragraph',content:'Description '+(i+1)} as any],parentId:null}]))
function Fixture() {
  const [view,setView] = useState<ViewLayout>('timeline')
  const [opened,setOpened] = useState('')
  const [database,setDatabase] = useState<Database>({
    id:'test',name:'Synthetic database',fields,rows,views:layouts.map(layout=>({
      id:layout,name:layout,layout,displayFieldId:['timeline','calendar'].includes(layout)?'start':layout==='board'?'status':layout==='map'?'location':['chart','dashboard'].includes(layout)?'status':undefined,
      metricFieldId:['chart','dashboard'].includes(layout)?'metric':undefined,
      boardGroup:layout==='timeline'?{fieldId:'status',hideEmpty:true}:undefined,
      filterGroups:layout==='timeline'?[{id:'g1',mode:'all',rules:[{id:'rule1',fieldId:'title',operator:'contains',value:''}]}]:undefined,
    }))
  })
  return <main className="app-shell" style={{display:'block',padding:12,minWidth:0}}>
    <div>{layouts.map(layout=><button type="button" key={layout} data-test-view={layout} onClick={()=>{setOpened('');setView(layout)}}>{layout}</button>)}</div>
    <DatabaseTable key={view} database={database} databases={[database]} pages={pages} scope="local" viewId={view} selectView={id=>setView(id as ViewLayout)}
      openPage={id=>setOpened(id)} rename={noop} updateViews={update=>setDatabase(old=>({...old,views:update(old.views)}))} copyView={noop}
      addRow={(cells,title)=>{setOpened('created:'+title);return ''}} renameRow={noop} updateTitleIcon={noop} updateTitleName={noop} addField={()=>''}
      recordAction={(row,action)=>setOpened(action+':'+row.pageId)} trashRecords={noop} duplicateRecords={noop} deleteField={noop} optionActions={{} as any} removeOption={noop}
      updateField={noop} updateCell={noop} moveRow={noop}/>
    <output id="opened">{opened}</output>
    <output id="views" hidden>{JSON.stringify(database.views)}</output>
  </main>
}
createRoot(document.getElementById('root')!).render(<Fixture/>)
