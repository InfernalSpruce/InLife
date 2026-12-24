import { createRoot } from 'react-dom/client'
import { useState } from 'react'
import { WorkspaceTrash } from '../../src/WorkspaceTrash'
import { Editor } from '../../src/Editor'
import '@fontsource-variable/inter'
import '@blocknote/mantine/style.css'
import '../../src/styles.css'
import '../../src/mobile.css'

const target = { id: 'ref', parentId: null, title: 'Занятие 11. High Poly', icon: '1️⃣', databaseIds: [], blocks: [] }
const page = { id: 'editor', parentId: null, title: 'Проверка', icon: 'file', databaseIds: [], blocks: [{ id: 'blank', type: 'paragraph', content: '' },
  { id: 'named-reference', type: 'paragraph', content: [{ type: 'listvaPageLink', props: { pageId: target.id, keepInline: true }, content: [{ type: 'text', text: target.title, styles: {} }] }] }] }
const trash = { ...page, id: 'trash', title: 'Тестовая страница', trashed: true }
function Fixture() {
  const [blocks, setBlocks] = useState(page.blocks)
  const [trashed, setTrashed] = useState([trash])
  return <main className="app-shell" style={{display:'block',padding:'40px'}}>
    <button id="open-trash" popoverTarget="workspace-trash">Корзина</button>
    <WorkspaceTrash pages={trashed as any} scope="local" theme="light"
      restore={id=>setTrashed(trashed.filter(p=>p.id!==id))}
      empty={ids=>setTrashed(trashed.filter(p=>!ids.includes(p.id)))}
      renderDatabase={()=>null} renderProperties={()=>null}/>
    <div style={{maxWidth:480,margin:'60px auto'}}>
      <Editor page={{...page,blocks} as any} scope="local" theme="light"
        onChange={setBlocks as any} onError={console.error} getPage={id=>id===target.id ? target as any : undefined} updateIcon={()=>{}}/>
    </div>
  </main>
}
createRoot(document.getElementById('root')!).render(<Fixture/>)
