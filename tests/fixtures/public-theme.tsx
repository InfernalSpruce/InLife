import { createRoot } from 'react-dom/client'
import { SharedWorkspace } from '../../src/SharedWorkspace'
import { Editor } from '../../src/Editor'
import { ShareSchemaUpgrade } from '../../src/ShareSchemaUpgrade'
import type { Page } from '../../src/model'
import { publishedDocument } from '../../src/sharedDocument'
import '@fontsource-variable/inter'
import '@blocknote/mantine/style.css'
import '../../src/styles.css'
import '../../src/mobile.css'

const theme = new URLSearchParams(location.search).get('theme') === 'dark' ? 'dark' : 'light'
document.documentElement.dataset.theme = theme
const root: Page = { id: 'public-root', parentId: null, title: 'Root', icon: '', databaseIds: [], blocks: [
  { id: 'link-text', type: 'paragraph', content: [{ type: 'link', href: 'https://example.test/', content: [{ type: 'text', text: 'External link', styles: {} }] }] },
  { id: 'private-ref', type: 'paragraph', content: [{ type:'listvaPageLink', props:{pageId:'private-target',keepInline:true}, content:[{type:'text',text:'PRIVATE_REFERENCE_TITLE',styles:{}}]}] },
  { id: 'deleted-ref', type: 'paragraph', content: [{ type:'listvaPageLink', props:{pageId:'',keepInline:true}, content:[{type:'text',text:'PRIVATE_DELETED_TITLE',styles:{}}]}] },
  { id: 'link-card', type: 'listvaSubpage', props: { pageId: 'public-child', appearance: 'card', cardColor: 'blue' } },
] }
const child: Page = { id: 'public-child', parentId: root.id, title: 'Public child', icon: '', databaseIds: [], blocks: [] }
const hidden: Page = { id: 'private-target', parentId: null, title: 'PRIVATE_REFERENCE_TITLE', icon: 'PRIVATE_REFERENCE_ICON', databaseIds: [], blocks: [] }
const source = publishedDocument({schema:1,pages:[root,child,hidden],databases:[]},root.id,true,
  {path:true,outline:true,download:false,tree:true},1,[child.id])
Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (value: string) => {
  document.body.dataset.copiedSql = value
} } })
createRoot(document.getElementById('root')!).render(<>
  <div id="private"><Editor page={root} theme={theme} scope="local" onChange={() => {}} onError={console.error}/></div>
  <main className="shared-page rich-shared-page"><SharedWorkspace source={source} id={root.id} token="synthetic" theme={theme}/></main>
  <ShareSchemaUpgrade projectUrl="https://testproject.supabase.co" recheck={() => { document.body.dataset.rechecked = 'true' }}/>
</>)
