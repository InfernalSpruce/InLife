import {useEffect, useState} from 'react'
import {createRoot} from 'react-dom/client'
import {Editor} from '../../src/Editor'
import type {Page} from '../../src/model'
import '@fontsource-variable/inter'
import '@blocknote/mantine/style.css'
import '../../src/styles.css'
import '../../src/mobile.css'

const initial: Page = {id:'widget-fixture', parentId:null, title:'Widget fixture', icon:'', databaseIds:[], blocks:[
 {id:'starter',type:'paragraph',content:''},
 {id:'stored',type:'listvaHtmlWidget',props:{html:'<script>top.postMessage({probe:"widget",action:"stored"},"*")</script>',height:180}},
]}
const fixture = window as Window & { widgetBlocks?: Page['blocks']; results?: unknown[] }
fixture.results = []
window.addEventListener('message', event => {
 if (event.data?.probe === 'widget') fixture.results?.push(event.data)
})
function Fixture() {
 const [page,setPage]=useState(initial)
 useEffect(()=>{fixture.widgetBlocks=page.blocks},[page.blocks])
 return <main className="main-shell"><div style={{margin: '35px auto',width:'min(85vw, 600px)'}}>
  <Editor page={page} scope="local" theme="light" onError={console.error} onChange={blocks=>setPage(old=>({...old,blocks}))}/>
 </div></main>
}
createRoot(document.getElementById('root')!).render(<Fixture/>)
