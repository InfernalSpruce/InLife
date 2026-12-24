import { writeLocal, readLocal } from '../../src/storage'
import type { CachedWorkspace, Page } from '../../src/model'
const pages: Page[] = [
  { id: 'parent', parentId: null, title: 'Parent', icon: 'file', blocks: [
    { id: 'text', type: 'paragraph', content: 'Preserved document text' },
    { id: 'explicit-link', type: 'listvaSubpage', props: { pageId: 'linked-child' } },
  ], databaseIds: [] },
  { id: 'unlinked-child', parentId: 'parent', title: 'Unlinked child', icon: 'file', blocks: [{ id:'child-text', type:'paragraph', content:'Do not delete this page' }], databaseIds: [] },
  { id: 'linked-child', parentId: 'parent', title: 'Linked child', icon: 'file', blocks: [{ id:'linked-text', type:'paragraph', content:'Linked child body' }], databaseIds: [] },
  { id: 'other-parent', parentId: null, title: 'Other parent', icon: 'file', blocks: [{ type:'paragraph', content:'Other notes' }], databaseIds: [] },
  { id: 'other-child', parentId: 'other-parent', title: 'Other child', icon: 'file', blocks: [], databaseIds: [] },
]
if (!sessionStorage.getItem('child-link-fixture')) {
  const snapshot: CachedWorkspace = { data: {schema:1,pages,databases:[]}, revision:null, dirty:false }
  await writeLocal('workspaces','local',snapshot)
  sessionStorage.setItem('child-link-fixture','1')
}
;(window as any).readChildLinkTestPages = async () => (await readLocal<CachedWorkspace>('workspaces','local'))?.data.pages
location.hash ||= '#parent'
await import('../../src/main')
