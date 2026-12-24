import {useState} from 'react'
import {createRoot} from 'react-dom/client'
import {Editor} from '../../src/Editor'
import type {Page} from '../../src/model'
import '@fontsource-variable/inter'
import '@blocknote/mantine/style.css'
import '../../src/styles.css'
import '../../src/mobile.css'

const initial: Page = {id:'fixture',title:'Integration fixture',parentId:null,icon:'',databaseIds:[],blocks:[
  {id:'starter',type:'paragraph',content:''},
  {id:'miro',type:'listvaLiveEmbed',props:{service:'miro',url:'https://miro.com/app/board/o9J_kkQxX78=/',name:'Board'}},
]}
function Fixture(){
  const [page,setPage]=useState(initial)
  return <main className="main-shell"><div style={{margin:'20px auto',width:'min(85vw,640px)'}}>
    <Editor page={page} scope="local" theme="light" onChange={blocks=>setPage(old=>({...old,blocks}))} onError={console.error}/>
  </div></main>
}
createRoot(document.getElementById('root')!).render(<Fixture/>)
