import { useState } from 'react'
import { createRoot } from 'react-dom/client'
import { Editor } from '../../src/Editor'
import { ChatGPTPageAction, ChatGPTSettings } from '../../src/ChatGPTDialog'
import '@fontsource-variable/inter'
import '@blocknote/mantine/style.css'
import '../../src/styles.css'
import '../../src/mobile.css'
const initial = {id:'test',parentId:null,title:'Test',icon:'',databaseIds:[],blocks:[
  {id:'before',type:'paragraph',content:'Leading paragraph first line'},
  {id:'middle',type:'bulletListItem',content:'Unselected private sibling',children:[{id:'nested',type:'paragraph',content:'Unselected private child'}]},
  {id:'after',type:'paragraph',content:'Trailing paragraph for selection testing.'},
]}
function Fixture(){
  const [page,setPage]=useState(initial)
  const [aiRequest,setAiRequest]=useState(0)
  const [settings,setSettings]=useState(false)
  return <>
    <header className="topbar"><div className="top-actions"><ChatGPTPageAction onClick={()=>setAiRequest(value=>value+1)}/></div></header>
    <main className="main-shell"><div style={{margin:'35px auto',width:'min(85vw, 430px)'}}>
      <Editor page={page as any} scope="local" theme="light" onError={console.error} aiRequest={aiRequest}
        openAiSettings={()=>setSettings(true)} onChange={(blocks:any)=>setPage(old=>({...old,blocks}))}/>
    </div></main>
    {settings && <ChatGPTSettings close={()=>setSettings(false)}/>}
  </>
}
createRoot(document.getElementById('root')!).render(<Fixture/>)
