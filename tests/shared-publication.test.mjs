import assert from 'node:assert/strict'
import { test } from 'node:test'
import { rolldown } from 'rolldown'
import { pruneDeletedPageLinks } from '../src/deletedPageLinks.ts'

test('one failed public page does not block subsequent batches, but refresh still reports failure', async t => {
  const mock = {
    './storage': 'export const cloud = globalThis.publicationFixture',
    './sharedDocument': 'export const SHARE_VISIBILITY_VERSION = 4, defaultPresentation = {}; export const publishedDocument = (_data, id, _children, _presentation, revision) => ({ id, revision })',
  }
  const bundle = await rolldown({
    input: './src/sharedPublication.ts',
    plugins: [{
      name: 'isolated publication transport',
      resolveId: id => Object.hasOwn(mock, id) ? '\0' + id : null,
      load: id => mock[id.slice(1)] ?? null,
    }],
  })
  const { output } = await bundle.generate({ format: 'es' })
  await bundle.close()
  const file = (token, revision, visibility_version = 4) => ({
    token, page_id: token, revision, visibility_version, include_children: false, sync_id: 'current',
  })
  const shares = [file('failed', 1), file('first-batch', 1), file('second-batch', 1), file('fresh', 2), file('newer', 3)]
  const writes = []
  const failure = new Error('one share failed')
  const listing = {
    eq: () => listing,
    abortSignal: () => Promise.resolve({ data: shares }),
  }
  globalThis.publicationFixture = {
    from: table => {
      assert.equal(table, 'inlife_page_shares')
      return {
        select: () => listing,
        update: ({ document }) => {
          const query = {
            eq: (field, value) => {
              if (field === 'token') assert.equal(document.id, value)
              if (field === 'document->>syncId') assert.equal(value, 'current')
              return query
            },
            select: () => query,
            abortSignal: () => query,
            maybeSingle: async () => {
              writes.push(document)
              return document.id === 'failed' ? { error: failure } : { data: { token: document.id } }
            },
          }
          return query
        },
      }
    },
  }
  t.after(() => delete globalThis.publicationFixture)
  const { refreshPublications } = await import('data:text/javascript;base64,' + Buffer.from(output[0].code).toString('base64'))
  await assert.rejects(refreshPublications('fixture-space', { schema: 1, pages: [], databases: [] }, 2), failure)
  assert.deepEqual(writes, [{ id: 'failed', revision: 2 }, { id: 'first-batch', revision: 2 }, { id: 'second-batch', revision: 2 }])
})

test('public database export omits reference-only links to private Buildin records', async () => {
  const virtual = '\0bookmark-fixture'
  const bundle = await rolldown({
    input: './src/sharedDocument.ts',
    plugins: [{
      name: 'ignore unrelated bookmark UI',
      resolveId: request => request === './WebBookmark' ? virtual : null,
      load: id => id === virtual ? 'export const bookmarkUrl = () => undefined, previewImage = () => undefined' : null,
    }],
  })
  const { output } = await bundle.generate({ format: 'es', codeSplitting: false })
  await bundle.close()
  const { publishedDocument, defaultPresentation } = await import('data:text/javascript;base64,' + Buffer.from(output[0].code).toString('base64'))
  const files = [JSON.stringify({ name: 'Reference', source: 'https://buildin.ai/docs/private-source', referenceOnly: true }),
    JSON.stringify({ name: 'Public', source: 'https://example.test/public.pdf' })]
  const text = text => ({ type: 'text', text, styles: { bold: true } })
  const cell = (href, label) => ({ type: 'tableCell', content: [{ type: 'link', href, content: [text(label)] }] })
  const table = { type: 'table', content: { type: 'tableContent', rows: [{ cells: [
    cell('https://buildin.ai/docs/00000000-0000-4000-8000-000000000001', 'Original record'),
    cell('https://example.test/attachment?token=fixture', 'Protected'),
    cell('https://buildin.ai/share/public-example', 'Public'),
  ] }] } }
  const root = { id: 'root', title: 'Root', parentId: null, databaseIds: ['db'], blocks: [table] }
  const child = { ...root, id: 'record', title: 'Record', parentId: 'root', databaseIds: [] }
  const workspace = { schema: 1, pages: [root, child], databases: [{ id: 'db', name: 'Files',
    fields: [{ id: 'files', kind: 'files', name: 'Files' }],
    rows: [{ id: 'row', pageId: child.id, cells: { files } }],
  }] }
  const result = publishedDocument(workspace, root.id, true, defaultPresentation, 1)
  assert.deepEqual(result.databases[0].rows[0].cells.files, [files[1]])
  assert.ok(!JSON.stringify(result).includes('private-source'))
  assert.ok(!JSON.stringify(result).includes('token=fixture'))
  assert.ok(!JSON.stringify(result).includes('/docs/00000000'))
  const publicLink = result.pages[0].blocks[0].content.rows[0].cells[2].content[0]
  assert.equal(publicLink.href, 'https://buildin.ai/share/public-example')
  assert.equal(publicLink.content[0].styles.bold, true)
})

test('restricted publication includes only selected branches, even with embedded database records and nested links', async () => {
  const virtual = '\0bookmark-selection-fixture'
  const bundle = await rolldown({
    input: './src/sharedDocument.ts',
    plugins: [{
      name: 'stub bookmark UI',
      resolveId: request => request === './WebBookmark' ? virtual : null,
      load: id => id === virtual ? 'export const bookmarkUrl = () => undefined, previewImage = () => undefined' : null,
    }],
  })
  const { output } = await bundle.generate({ format: 'es', codeSplitting: false })
  await bundle.close()
  const { publishedDocument, defaultPresentation } = await import('data:text/javascript;base64,' + Buffer.from(output[0].code).toString('base64'))
  const page = (id, parentId, title = id) => ({ id, parentId, title, databaseIds: [], blocks: [] })
  const root = page('root', null)
  root.databaseIds = ['db']
  root.blocks = [
    { type: 'listvaSubpage', props: { pageId: 'private' } },
    { type: 'paragraph', content: [{ type: 'listvaPageLink', props: { pageId: 'hidden-record' }, content: [{ type: 'text', text: 'not public' }] }] },
  ]
  const pages = [root, page('folder', 'root'), page('published', 'folder'), page('private', 'folder', 'secret'),
    page('detached', 'private'), page('hidden-record', 'folder', 'not public'), page('new-after-publish', 'folder'),
    page('unrelated', null)]
  const db = { id: 'db', name: 'db', fields: [], rows: [{ id: 'row', pageId: 'hidden-record', cells: {} }] }
  const input = { schema: 1, pages, databases: [db] }
  const selection = ['folder','published','detached','unrelated']
  const result = publishedDocument(input, root.id, true, { ...defaultPresentation, tree: true }, 2, selection)
  assert.deepEqual(result.pages.map(item => item.id), ['root','folder','published'])
  assert.deepEqual(result.databases[0].rows, [])
  assert.equal(result.selectionVersion, 1)
  assert.equal(result.presentation.tree, true)
  assert.equal(result.pages[0].blocks.length, 1)
  assert.deepEqual(result.pages[0].blocks[0].content, [])
  assert.ok(!JSON.stringify(result).includes('secret'))
  const closed = publishedDocument(input, root.id, false, defaultPresentation, 3, [])
  assert.deepEqual(closed.pages.map(item => item.id), ['root'])
  const legacy = publishedDocument(input, root.id, true, defaultPresentation, 3)
  assert.ok(legacy.pages.some(item => item.id === 'new-after-publish'))
})

test('a named inline reference to an unpublished page does not disclose its generated title or icon', async () => {
  const virtual = '\\0bookmark-reference-fixture'
  const bundle = await rolldown({
    input: './src/sharedDocument.ts',
    plugins: [{
      name: 'stub bookmark UI',
      resolveId: request => request === './WebBookmark' ? virtual : null,
      load: id => id === virtual ? 'export const bookmarkUrl = () => undefined, previewImage = () => undefined' : null,
    }],
  })
  const { output } = await bundle.generate({ format: 'es', codeSplitting: false })
  await bundle.close()
  const { publishedDocument, defaultPresentation } = await import('data:text/javascript;base64,' + Buffer.from(output[0].code).toString('base64'))
  const reference = (pageId, text, keepInline = true) => ({ type: 'listvaPageLink', props: {pageId, keepInline}, content: [{ type: 'text', text, styles: {} }] })
  const root = { id: 'public', title: 'Source', parentId: null, databaseIds: [], blocks: [
    { type: 'paragraph', content: [{type:'text',text:'See ',styles:{}}, reference('outside','PRIVATE_TITLE'), reference('child','HIDDEN_CHILD'), reference('visible','Visible page'), reference('outside','Custom public label',false)] },
    { type: 'table', content: { type:'tableContent',rows:[{cells:[{type:'tableCell',content:[reference('outside','PRIVATE_TITLE')]}]}] } },
  ] }
  const input = { schema: 1, pages: [root,
    {id:'outside',title:'PRIVATE_TITLE',icon:'PRIVATE_ICON',parentId:null,blocks:[],databaseIds:[]},
    {id:'child',title:'HIDDEN_CHILD',icon:'SECRET_ICON',parentId:root.id,blocks:[],databaseIds:[]},
    {id:'visible',title:'Visible page',parentId:root.id,blocks:[],databaseIds:[]}], databases: [] }
  for (const [children, selected] of [[false,undefined],[true,['visible']]]) {
    const result = publishedDocument(input, root.id, children, defaultPresentation, 3, selected)
    const serialized = JSON.stringify(result)
    for (const secret of ['PRIVATE_TITLE','PRIVATE_ICON','HIDDEN_CHILD','SECRET_ICON','"pageId":"outside"']) assert.ok(!serialized.includes(secret),secret)
    assert.ok(serialized.includes('Custom public label'))
    assert.equal(result.pages.some(page=>page.id==='visible'),children)
    if (children) assert.ok(result.pages[0].blocks[0].content.some(part=>part.type==='listvaPageLink'&&part.props.pageId==='visible'))
  }
})

test('deleting a named reference retains its private label without leaking it into the public document', async () => {
  const part=(title,keepInline)=>({type:'listvaPageLink',props:{pageId:'private',keepInline},content:[{type:'text',text:title,styles:{bold:true}}]})
  const blocks=[{type:'paragraph',content:[part('PRIVATE_REMOVED_TITLE',true),part('Custom public description',false)]}]
  const result=pruneDeletedPageLinks(blocks,new Map([['private','PRIVATE_REMOVED_TITLE']]))
  assert.equal(result[0].content[0].type,'listvaPageLink')
  assert.equal(result[0].content[0].props.pageId,'')
  assert.equal(result[0].content[0].content[0].text,'PRIVATE_REMOVED_TITLE')
  assert.equal(result[0].content[1].text,'Custom public description')
  const bundle=await rolldown({input:'./src/sharedDocument.ts',plugins:[{
    name:'stub bookmark UI',resolveId:request=>request==='./WebBookmark'?'\\0bookmark-removed':null,
    load:id=>id==='\\0bookmark-removed'?'export const bookmarkUrl = () => undefined, previewImage = () => undefined':null
  }]})
  const {output}=await bundle.generate({format:'es',codeSplitting:false});await bundle.close()
  const {publishedDocument,defaultPresentation}=await import('data:text/javascript;base64,'+Buffer.from(output[0].code).toString('base64'))
  const page={id:'root',title:'Root',parentId:null,blocks:result,databaseIds:[]}
  const published=publishedDocument({schema:1,pages:[page],databases:[]},page.id,false,defaultPresentation,1)
  assert.ok(!JSON.stringify(published).includes('PRIVATE_REMOVED_TITLE'))
  assert.ok(JSON.stringify(published).includes('Custom public description'))
})

test('public database snapshots obey sorted view limits before removing hidden groups', async () => {
  const virtual = '\0bookmark-fixture'
  const bundle = await rolldown({ input: './src/sharedDocument.ts', plugins: [{
    name: 'ignore unrelated bookmark UI',
    resolveId: request => request === './WebBookmark' ? virtual : null,
    load: id => id === virtual ? 'export const bookmarkUrl = () => undefined, previewImage = () => undefined' : null,
  }] })
  const { output } = await bundle.generate({ format: 'es', codeSplitting: false })
  await bundle.close()
  const { publishedDocument, defaultPresentation } = await import('data:text/javascript;base64,' + Buffer.from(output[0].code).toString('base64'))
  const page = (id, title) => ({ id, title, icon: 'file', parentId: null, databaseIds: [], blocks: [] })
  const root = { ...page('root', 'Root'), databaseIds: ['db'] }
  const records = [page('low', 'Below limit'), page('top', 'Hidden group'), page('next', 'Visible'), page('middle', 'Second excluded')]
  const db = { id: 'db', name: 'Records', fields: [{ id: 'rank', name: 'Rank', kind: 'number' }, { id: 'status', name: 'Status', kind: 'select', options: ['private','visible'] }],
    rows: records.map((record, index) => ({ id: record.id, pageId: record.id, cells: { rank: [1,100,80,10][index], status: index === 1 ? 'private' : 'visible' } })),
    views: [{ id:'limited', name:'Limited', layout:'table', limit:2, sorts:[{ id:'rank-sort',fieldId:'rank',direction:'desc' }], boardGroup:{fieldId:'status',hiddenKeys:['private']} }],
  }
  const document = { schema:1, pages:[root,...records], databases:[db] }
  const published = publishedDocument(document,root.id,false,defaultPresentation,1)
  assert.deepEqual(published.databases[0].rows.map(row=>row.pageId), ['next'])
  assert.deepEqual(published.pages.map(page=>page.id),['root','next'])
  const timeline = { ...db, views: [{ ...db.views[0], layout:'timeline' }] }
  assert.deepEqual(publishedDocument({...document,databases:[timeline]},root.id,false,defaultPresentation,1).databases[0].rows.map(row=>row.pageId),['next'])
  const ungrouped = { ...db, views: [{ ...db.views[0], boardGroup:undefined }] }
  assert.deepEqual(new Set(publishedDocument({...document,databases:[ungrouped]},root.id,false,defaultPresentation,1).databases[0].rows.map(row=>row.pageId)),new Set(['top','next']))
  const second = { id:'ascending', name:'Second', limit:1, sorts:[{id:'rank-sort',fieldId:'rank',direction:'asc'}] }
  const combined = {...db,views:[...db.views,second]}
  assert.deepEqual(new Set(publishedDocument({...document,databases:[combined]},root.id,false,defaultPresentation,1).databases[0].rows.map(row=>row.pageId)),new Set(['low','next']))
})
