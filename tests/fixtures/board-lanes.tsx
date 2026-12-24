import { createRoot } from 'react-dom/client'
import { StatusBoard } from '../../src/DatabaseLayouts'
import { DEFAULT_TABLE_VIEW, type Field, type Page, type Row } from '../../src/model'
import '../../src/styles.css'
import '../../src/mobile.css'

const group: Field = {id:'day', name:'Day', kind:'text'}
const subgroup: Field = {id:'priority', name:'Priority', kind:'select', options:['High','Low']}
const rows: Row[] = [ ...Array.from({length:7},(_,i)=>({id:'h'+i,pageId:'h'+i,cells:{day:'Day '+i,priority:'High'}})),
  {id:'l',pageId:'l',cells:{day:'Day 0',priority:'Low'}}]
const pages = new Map<string,Page>(rows.map(row=>[row.pageId,{id:row.pageId,parentId:null,title:'Record '+row.id,icon:'',blocks:[],databaseIds:[]}]))
createRoot(document.getElementById('root')!).render(<div data-theme="dark" className="database" style={{width:'min(900px, 95vw)', margin:'12px'}}>
  <StatusBoard rows={rows} pages={pages} field={group} subgroup={subgroup} view={{...DEFAULT_TABLE_VIEW, layout:'board',boardGroup:{hideEmpty:true},boardSubgroup:{hideEmpty:true}}}
    openPage={()=>{}} addRow={()=>{}} updateCell={()=>{}} moveRow={()=>{}} visibleFields={[]} recordActions={()=>null} displayValue={(row,field)=>row.cells[field.id]}/>
</div>)
