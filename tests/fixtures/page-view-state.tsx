import { useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { pageViewScope, usePageScroll, usePageViews } from '../../src/pageViewState'
import { SharedWorkspace } from '../../src/SharedWorkspace'
import { DEFAULT_TABLE_VIEW, type Page } from '../../src/model'
import type { PublishedDocument } from '../../src/sharedDocument'
import '@fontsource-variable/inter'
import '@blocknote/mantine/style.css'
import '../../src/styles.css'
import '../../src/mobile.css'

const root: Page = { id: 'public-root', parentId: null, title: 'Root', icon: '', databaseIds: ['db'], blocks:
  [{id:'public-check',type:'checkListItem',content:'Synthetic checklist item'}, { id: 'root-db',type:'listvaDatabase',props:{ databaseId:'db' }}, ...Array.from({length: 80}, (_,index) => ({ id: 'root-' + index, type: 'paragraph', content: 'Root line ' + index }))] }
const child: Page = { id: 'public-child', parentId: root.id, title: 'Public child', icon: '', databaseIds: [], blocks:
  Array.from({length: 80}, (_,index) => ({ id: 'child-' + index, type: 'paragraph', content: 'Child line ' + index })) }
const source: PublishedDocument = { version: 2, revision: 1, syncId: 'test', root: root.id, pages: [root, child],
  databases: [{id:'db', name:'Sample database', fields:[], rows:[], views:[{...DEFAULT_TABLE_VIEW,id:'table',name:'Table'}, {...DEFAULT_TABLE_VIEW,id:'list',name:'List',layout:'list'}]}],
  presentation: { path: true, outline: true, download: false, tree: true } }
function Fixture(){
  const [page,setPage] = useState('a')
  const [scope,setScope] = useState('workspace-one')
  const [side,setSide] = useState(false)
  const [delayed,setDelayed] = useState(false)
  const [short,setShort] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  const scroll = usePageScroll(page ? page.startsWith('public-') ? pageViewScope('shared:'+root.id,page === 'public-b' ? child.id : root.id) : pageViewScope(scope,page) : undefined,ref,side)
  const views = usePageViews(scope)
  function navigate(id:string,wait=false){
    scroll()
    setDelayed(wait)
    setShort(wait)
    setPage(id)
  }
  useEffect(() => {
    if (!delayed) return
    const timer=setTimeout(()=>{setShort(false);setDelayed(false)},350)
    return ()=>clearTimeout(timer)
  },[delayed])
  const publicId = page === 'public-b' ? child.id : root.id
  useEffect(() => {
    const onHash = () => navigate(location.hash.slice(1) === child.id ? 'public-b' : 'public-a')
    window.addEventListener('hashchange', onHash)
    return () => window.removeEventListener('hashchange', onHash)
  })
  return <>
    <nav style={{position:'fixed',top:0,left:0,zIndex:20,background:'white'}}>
      <button id="a" onClick={()=>navigate('a')}>A</button>
      <button id="b" onClick={()=>navigate('b')}>B</button>
      <button id="close" onClick={()=>navigate('')}>Close</button>
      <button id="delayed" onClick={()=>navigate('a', true)}>Delayed A</button>
      <button id="scope" onClick={()=>{scroll();setScope(scope==='workspace-one'?'workspace-two':'workspace-one')}}>Scope</button>
      <button id="split" onClick={()=>{scroll();setSide(!side)}}>Split</button>
      <button id="public" onClick={()=>navigate('public-a')}>Public</button>
    </nav>
    <div ref={ref} id="pane" style={side?{height:'80vh',overflow:'auto'}:undefined}>
      {page.startsWith('public-') ? <main className="shared-page rich-shared-page"><SharedWorkspace source={source} id={publicId} token="synthetic" theme="light"/></main>
      : page && <main id="normal" style={{height:short?'100px':page==='a'?'2800px':'1900px',paddingTop:40}}>
        <button id="choose" onClick={()=>views.select(page+'/db','list')}>Select list</button>
        <output id="current-view">{views.active(page+'/db')??'table'}</output>
      </main>}
    </div>
  </>
}
createRoot(document.getElementById('root')!).render(<Fixture/>)
