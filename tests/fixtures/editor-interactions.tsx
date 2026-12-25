import {useState} from 'react'
import {createRoot} from 'react-dom/client'
import {Editor} from '../../src/Editor'
import {prepareWorkspacePage} from '../../src/workspaceBlocks'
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
 {id:'heading',type:'heading',props:{level:1,isToggleable:true},content:'Toggle heading'},
 {id:'code',type:'codeBlock',props:{language:'javascript'},content:'const value = 123'}

]}
const target = {id:'ref-target',parentId:null,title:'Reference target',icon:'',databaseIds:[],blocks:[{id:'reference-block',type:'paragraph',content:'One two three four five six seven eight nine'},{id:'replacement-block',type:'paragraph',content:'Second target'}]}
const reference = {type:'listvaPageLink',props:{pageId:target.id,keepInline:true},content:[{type:'text',text:target.title,styles:{}}]}
const imported = {...initial,id:'buildin-owner',blocks:[{id:'ref',type:'paragraph',content:[reference]}]}
const normalized = prepareWorkspacePage(imported as any,new Set(),new Map([[target.id,target as any]]))
if (normalized.blocks[0].type !== 'paragraph' || !Array.isArray(normalized.blocks[0].content) ||
    normalized.blocks[0].content[0]?.type !== 'listvaPageLink') throw new Error('Named reference lost during workspace normalization')
function Fixture(){
 const [page,setPage]=useState(initial)
 const [destination,setDestination]=useState(target)
 const [opened,setOpened]=useState('')
 const [targetHidden,setTargetHidden]=useState(false)

 return <main className="main-shell"><div style={{margin: '35px auto',width:'min(85vw, 430px)'}}>
 <Editor page={page as any} scope="local" theme="light" linkablePages={targetHidden?[]:[destination as any]} getPage={id=>!targetHidden&&id===destination.id?destination as any:undefined}
 createSubpage={()=>'fixture-subpage'} createDatabase={()=>'fixture-db'} chooseDatabase={insert=>insert('fixture-db')}
 pageHref={id=>'#'+id} openPage={(id,block)=>setOpened(block ? id+'/'+block : id)} onError={console.error} onChange={(blocks:any)=>setPage(old=>({...old,blocks}))}/>
 <button id="rename-target" onClick={()=>setDestination({...destination,title:'Renamed target'})}>Rename test page</button>
 <button id="toggle-target" onClick={()=>setTargetHidden(hidden=>!hidden)}>Toggle test page availability</button>
 <output id="opened-target">{opened}</output>
 </div></main>
}
createRoot(document.getElementById('root')!).render(<Fixture/>)
