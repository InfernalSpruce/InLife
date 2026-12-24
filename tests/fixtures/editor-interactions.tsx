import {useState} from 'react'
import {createRoot} from 'react-dom/client'
import {Editor} from '../../src/Editor'
import '@fontsource-variable/inter'
import '@blocknote/mantine/style.css'
import '../../src/styles.css'
import '../../src/mobile.css'
const initial = {id:'test', parentId:null, title:'Test', icon:'', databaseIds:[], blocks:[
 {id:'before',type:'paragraph',content:'Leading paragraph first line'},
 {id:'parent',type:'bulletListItem',content:'Parent list item',children:[
   {id:'nested1',type:'bulletListItem',content:'Nested alpha'},
   {id:'nested2',type:'bulletListItem',content:'Nested omega'},
 ]},
 {id:'after',type:'paragraph',content:'Trailing paragraph for selection testing with enough text to wrap across a couple of lines.'},
 {id:'toggle',type:'toggleListItem',content:'Toggle item'},
 {id:'heading',type:'heading',props:{level:1,isToggleable:true},content:'Toggle heading'}

]}
const target = {id:'ref-target',parentId:null,title:'Reference target',icon:'',databaseIds:[],blocks:[]}
function Fixture(){
 const [page,setPage]=useState(initial)
 return <main className="main-shell"><div style={{margin: '35px auto',width:'min(85vw, 430px)'}}>
 <Editor page={page as any} scope="local" theme="light" linkablePages={[target as any]} getPage={id=>id===target.id?target as any:undefined} onError={console.error} onChange={(blocks:any)=>setPage(old=>({...old,blocks}))}/>
 </div></main>
}
createRoot(document.getElementById('root')!).render(<Fixture/>)
