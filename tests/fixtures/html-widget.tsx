import {useEffect, useState} from 'react'
import {createRoot} from 'react-dom/client'
import {Editor} from '../../src/Editor'
import {BlockNoteEditor} from '@blocknote/core'
import {editorSchema} from '../../src/editorSchema'
import type {Page} from '../../src/model'
import '@fontsource-variable/inter'
import '@blocknote/mantine/style.css'
import '../../src/styles.css'
import '../../src/mobile.css'

const initial: Page = {id:'widget-fixture', parentId:null, title:'Widget fixture', icon:'', databaseIds:[], blocks:[
 {id:'starter',type:'paragraph',content:''},
 {id:'stored',type:'listvaHtmlWidget',props:{html:'<script>top.postMessage({probe:"widget",action:"stored"},"*")</script>',height:180}},
]}
const fixture = window as Window & { widgetBlocks?: Page['blocks']; results?: unknown[];
  changeWidget?: (id: string, html: string) => void; widgetRoundTrip?: (html: string) => unknown }
fixture.widgetRoundTrip = html => {
  const instance = BlockNoteEditor.create({schema:editorSchema})
  try {
    const exported = instance.blocksToHTMLLossy([{type:'listvaHtmlWidget',props:{html,height:440,width:510}}])
    const parsed = instance.tryParseHTMLToBlocks(exported)
    return {exported,parsed,activeScript:!!new DOMParser().parseFromString(exported,'text/html').querySelector('script')}
  } finally { instance._tiptapEditor.destroy() }
}
fixture.results = []
window.addEventListener('message', event => {
 if (event.data?.probe === 'widget') fixture.results?.push(event.data)
})
function Fixture() {
 const [page,setPage]=useState(initial)
 useEffect(()=>{fixture.widgetBlocks=page.blocks},[page.blocks])
 useEffect(()=>{
  fixture.changeWidget=(id,html)=>setPage(old=>({...old,blocks:old.blocks.map(block=>block.type==='listvaHtmlWidget' && block.id===id ?
    {...block,props:{...block.props,html}} : block)}))
  return ()=>{fixture.changeWidget=undefined}
 },[])
 return <main className="main-shell"><div style={{margin: '35px auto',width:'min(85vw, 600px)'}}>
  <Editor page={page} scope="local" theme="light" onError={console.error} onChange={blocks=>setPage(old=>({...old,blocks}))}/>
 </div></main>
}
createRoot(document.getElementById('root')!).render(<Fixture/>)
