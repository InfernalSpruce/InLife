import { createRoot } from 'react-dom/client'
import { SharedWorkspace } from '../../src/SharedWorkspace'
import { Editor } from '../../src/Editor'
import { ShareSchemaUpgrade } from '../../src/ShareSchemaUpgrade'
import type { Page } from '../../src/model'
import type { PublishedDocument } from '../../src/sharedDocument'
import '@fontsource-variable/inter'
import '@blocknote/mantine/style.css'
import '../../src/styles.css'
import '../../src/mobile.css'

const theme = new URLSearchParams(location.search).get('theme') === 'dark' ? 'dark' : 'light'
document.documentElement.dataset.theme = theme
const root: Page = { id: 'public-root', parentId: null, title: 'Root', icon: '', databaseIds: [], blocks: [
  { id: 'link-text', type: 'paragraph', content: [{ type: 'link', href: 'https://example.test/', content: [{ type: 'text', text: 'External link', styles: {} }] }] },
  { id: 'link-card', type: 'listvaSubpage', props: { pageId: 'public-child', appearance: 'card', cardColor: 'blue' } },
] }
const child: Page = { id: 'public-child', parentId: root.id, title: 'Public child', icon: '', databaseIds: [], blocks: [] }
const source: PublishedDocument = { version: 2, revision: 1, syncId: 'test', root: root.id, pages: [root, child], databases: [],
  presentation: { path: true, outline: true, download: false, tree: true } }
Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (value: string) => {
  document.body.dataset.copiedSql = value
} } })
createRoot(document.getElementById('root')!).render(<>
  <div id="private"><Editor page={root} theme={theme} scope="local" onChange={() => {}} onError={console.error}/></div>
  <main className="shared-page rich-shared-page"><SharedWorkspace source={source} id={root.id} token="synthetic" theme={theme}/></main>
  <ShareSchemaUpgrade projectUrl="https://testproject.supabase.co" recheck={() => { document.body.dataset.rechecked = 'true' }}/>
</>)
