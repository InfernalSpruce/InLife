import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { mergeWorkspace } from '../src/workspaceMerge.ts'
import { mirrorRecordRelations } from '../src/relationCleanup.ts'
import { keepRecoveryCopy, rebaseLocalWorkspace, reconcileQueuedDrafts, settleQueuedDrafts } from '../src/workspaceRecovery.ts'

const block = (id, text) => ({ id, type: 'paragraph', content: text })
const page = (id, blocks = []) => ({ id, title: id, blocks, parentId: null, databaseIds: [] })
const workspace = (...pages) => ({ schema: 1, pages, databases: [] })

test('retrying the same merge preserves one recovery copy and retains later distinct drafts', () => {
  const first = { at: '2026-12-19T17:00:00Z', data: workspace(page('x', [block('one', 'First')])) }
  const one = keepRecoveryCopy(undefined, first)
  const retry = keepRecoveryCopy(one, { data: structuredClone(first.data), at: '2026-12-19T17:01:00Z' })
  assert.strictEqual(retry, one)
  const later = { at: '2026-12-19T17:02:00Z', data: workspace(page('x', [block('one', 'Second')])) }
  assert.deepEqual(keepRecoveryCopy(retry, later), [first, later])
})

test('identical queued snapshots still preserve changes made against different ancestors', () => {
  const kept = page('home')
  const deleted = page('remove')
  const base = workspace(kept, deleted)
  const draft = workspace(kept)
  const live = workspace(kept, deleted, page('added-elsewhere'))
  const first = { at: 'first', data: draft, queued: { id: 'tab-deleted', base } }
  const second = { at: 'second', data: structuredClone(draft), queued: { id: 'tab-no-deletion', base: draft } }
  const history = keepRecoveryCopy(keepRecoveryCopy(undefined, first), second)
  const result = reconcileQueuedDrafts(live, history)
  assert.deepEqual(result.data.pages.map(p => p.id), ['home', 'added-elsewhere'])
  assert.deepEqual(result.conflicts, [])
  assert.deepEqual(result.handled, new Set(['tab-deleted', 'tab-no-deletion']))
  assert.strictEqual(keepRecoveryCopy(history, second), history)
})

test('a stale local tab cannot overwrite another tab’s page, even after several queued writes', () => {
  const snapshot = (data, localWriteId) => ({ data, localWriteId, revision: null, dirty: false })
  const baseline = snapshot(workspace(), 'baseline')
  const first = snapshot(workspace(page('a')), 'first')
  const second = snapshot(workspace(page('b')), 'second')
  assert.strictEqual(rebaseLocalWorkspace(undefined, baseline, first).snapshot, first, 'simultaneous window startup keeps already saved data')
  const rebased = rebaseLocalWorkspace(baseline, second, first)
  assert.equal(rebased.conflict, false)
  assert.deepEqual(rebased.snapshot.data.pages.map(page => page.id), ['a', 'b'])
  const later = snapshot(workspace(page('b', [block('one', 'More typing')])), 'third')
  const next = rebaseLocalWorkspace({ data: second.data }, later, rebased.snapshot)
  assert.equal(next.conflict, false)
  assert.deepEqual(next.snapshot.data.pages, [page('a'), page('b', [block('one', 'More typing')])])
})

test('incompatible edits in local tabs keep the first confirmed content and preserve the other draft for recovery', () => {
  const snapshot = (text, localWriteId) => ({ data: workspace(page('x', [block('one', text)])), localWriteId, revision: null, dirty: false })
  const base = snapshot('original', 'a'), tabOne = snapshot('kitten', 'b'), tabTwo = snapshot('airplane', 'c')
  const result = rebaseLocalWorkspace(base, tabTwo, tabOne)
  assert.equal(result.conflict, true)
  assert.equal(result.snapshot.data.pages[0].blocks[0].content, 'kitten')
  assert.equal(tabTwo.data.pages[0].blocks[0].content, 'airplane')
})

test('adds offline pages and blocks while retaining independent cloud edits', () => {
  const original = workspace(page('home', [block('intro', 'Original')]))
  const offline = workspace(page('home', [block('intro', 'Original'), block('offline', 'New block')]), page('new', [block('body', 'New page')]))
  const cloud = workspace(page('home', [block('intro', 'Cloud edit')]))
  assert.deepEqual(mergeWorkspace(structuredClone(original), offline, cloud), {
    document: workspace(page('home', [block('intro', 'Cloud edit'), block('offline', 'New block')]), offline.pages[1]),
    conflict: false,
  })
})

test('flags competing edits and respects an independent deletion', () => {
  const original = workspace(page('home', [block('intro', 'Original'), block('old', 'Remove')]))
  const offline = workspace(page('home', [block('intro', 'Offline edit')]))
  const cloud = workspace(page('home', [block('intro', 'Cloud edit'), block('old', 'Remove')]))
  assert.deepEqual(mergeWorkspace(original, offline, cloud), {
    document: workspace(page('home', [block('intro', 'Cloud edit')])), conflict: true,
  })
})

test('recovers a new top-level page from a cache without a saved base', () => {
  const draft = page('new', [block('body', 'Offline text')])
  assert.deepEqual(mergeWorkspace(undefined, workspace(draft), workspace(page('cloud'))), {
    document: workspace(page('cloud'), draft), conflict: true,
  })
})

test('merges concurrent edits inside one formatted text block when the edits do not overlap', () => {
  const rich = value => ({ id: 'intro', type: 'paragraph', content: [{ type: 'text', text: value, styles: { bold: true } }] })
  const before = workspace(page('home', [rich('Начало 👋 середина конец')]))
  const device = workspace(page('home', [rich('Первое 👋 середина конец')]))
  const remote = workspace(page('home', [rich('Начало 👋 середина финал')]))
  const result = mergeWorkspace(before, device, remote)
  assert.equal(result.conflict, false)
  assert.deepEqual(result.document, workspace(page('home', [rich('Первое 👋 середина финал')])))
})

test('keeps a device reorder when cloud changed only text; incompatible reorders and overlapping text get flagged', () => {
  const a = block('a', 'one'), b = block('b', 'two'), c = block('c', 'three')
  const original = workspace(page('home', [a, b, c]))
  const reordered = workspace(page('home', [b, a, c]))
  const edited = workspace(page('home', [a, b, block('c', 'edited')]))
  assert.deepEqual(mergeWorkspace(original, reordered, edited), {
    document: workspace(page('home', [b, a, block('c', 'edited')])), conflict: false,
  })
  assert.equal(mergeWorkspace(original, reordered, workspace(page('home', [a, c, b]))).conflict, true)
  assert.equal(mergeWorkspace(original, workspace(page('home', [block('a', 'once'), b, c])),
    workspace(page('home', [block('a', 'only'), b, c]))).conflict, true)
})

test('two devices can edit independent links and choices in the same record', () => {
  const withCells = cells => ({ ...workspace(), databases: [{ id: 'database', name: 'Test',
    fields: [{ id: 'links', kind: 'relation' }, { id: 'tags', kind: 'multi-select' }],
    rows: [{ id: 'record', pageId: 'page', cells }],
  }] })
  const before = withCells({ links: ['a', 'b', 'c'], tags: ['red'] })
  const device = withCells({ links: ['a', 'c', 'd'], tags: ['red', 'blue'] })
  const cloud = withCells({ links: ['b', 'c', 'e'], tags: ['red', 'green'] })
  const result = mergeWorkspace(before, device, cloud)
  assert.equal(result.conflict, false)
  assert.deepEqual(result.document.databases[0].rows[0].cells, { links: ['c', 'e', 'd'], tags: ['red', 'green', 'blue'] })
  const partial = withCells({ links: ['b', 'c', 'e'], tags: ['red', 'green'], '!buildin-partial:links': '["b","c","e"]' })
  assert.equal(mergeWorkspace(before, device, partial).conflict, true)
})

test('merging two valid folder moves does not create an invisible cyclic branch', () => {
  const a = page('a'), b = page('b'), c = page('c')
  const before = workspace(a, b, c)
  const device = workspace({ ...a, parentId: 'b' }, b, { ...c, title: 'Offline edit' })
  const cloud = workspace(a, { ...b, parentId: 'a' }, c)
  const result = mergeWorkspace(before, device, cloud)
  assert.equal(result.conflict, true)
  assert.deepEqual(result.document.pages.map(page => [page.id, page.parentId]), [['a', null], ['b', 'a'], ['c', null]])
  assert.equal(result.document.pages[2].title, 'Offline edit')
})

test('keeps new pages and moved branches reachable if their destination was deleted or trashed', () => {
  const folder = page('folder'), original = page('original'), sibling = { ...page('sibling'), parentId: 'folder' }
  const offline = workspace(folder, { ...original, parentId: 'folder' }, sibling,
    { ...page('new'), parentId: 'folder' }, { ...page('nested'), parentId: 'new' })
  const before = workspace(folder, original, sibling)
  const removed = mergeWorkspace(before, offline, workspace(original))
  assert.equal(removed.conflict, true)
  assert.deepEqual(removed.document.pages.map(page => [page.id, page.parentId]), [
    ['original', null], ['new', null], ['nested', 'new'],
  ])
  const trashed = mergeWorkspace(before, offline, workspace({ ...folder, trashed: true }, original, sibling))
  assert.equal(trashed.conflict, true)
  assert.deepEqual(trashed.document.pages.map(page => [page.id, page.parentId, !!page.trashed]), [
    ['folder', null, true], ['original', null, false], ['sibling', 'folder', false], ['new', null, false], ['nested', 'new', false],
  ])
})

test('keeps new offline blocks in their section when cloud edited the page too', () => {
  const title = block('title', 'Start'), body = block('body', 'Body'), next = block('next', 'Next section')
  const base = workspace(page('home', [title, body, next]))
  const device = workspace(page('home', [title, block('one','First'), block('two','Second'), body, next]))
  const cloud = workspace(page('home', [title, body, block('online','Online note'), block('next','Renamed section')]))
  const result = mergeWorkspace(base, device, cloud)
  assert.equal(result.conflict, false)
  assert.deepEqual(result.document.pages[0].blocks.map(item => item.id), ['title', 'one', 'two', 'body', 'online', 'next'])
  assert.equal(result.document.pages[0].blocks.at(-1).content, 'Renamed section')
})

test('merges independent single-cell edits in a simple table without merging structural edits', () => {
  const cell = text => ({ type: 'tableCell', props: { textColor: 'default' }, content: [{ type: 'text', text, styles: {} }] })
  const tbl = (a, b, c) => ({ id: 'table', type: 'table', content: { type: 'tableContent', rows: [
    { cells: [cell(a), cell(b), cell(c)] },
  ] } })
  const make = (...args) => workspace(page('home', [tbl(...args)]))
  const before = make('a', 'b', 'c')
  const result = mergeWorkspace(before, make('offline', 'b', 'c'), make('a', 'online', 'c'))
  assert.deepEqual(result, { document: make('offline', 'online', 'c'), conflict: false })
  assert.equal(mergeWorkspace(before, make('b', 'a', 'c'), make('a', 'b', 'online')).conflict, true)
})

test('permanently deleted cloud pages are not silently resurrected by concurrent edits', () => {
  const deleted = page('deleted', [block('body', 'old text')])
  const base = workspace(deleted)
  const offline = workspace({ ...deleted, blocks: [block('body', 'local edit')] },
    { ...page('new'), parentId: 'deleted' })
  const result = mergeWorkspace(base, offline, workspace())
  assert.equal(result.conflict, true)
  assert.deepEqual(result.document.pages.map(page => [page.id, page.parentId]), [['new', null]])
})

test('a concurrent cell edit cannot resurrect a permanently deleted database row', () => {
  const record = page('record'), neighbor = page('neighbor')
  const rows = [{ id: 'r', pageId: record.id, cells: { score: 1 } }, { id: 'n', pageId: neighbor.id, cells: { score: 1 } }]
  const make = (pages, records) => ({ schema: 1, pages, databases: [{ id: 'scores', name: 'Scores', fields: [], rows: records }] })
  const before = make([record, neighbor], rows)
  const offline = make([record, neighbor], [{ ...rows[0], cells: { score: 2 } }, { ...rows[1], cells: { score: 3 } }])
  const cloud = make([neighbor], [rows[1]])
  const result = mergeWorkspace(before, offline, cloud)
  assert.equal(result.conflict, true)
  assert.deepEqual(result.document, make([neighbor], [{ ...rows[1], cells: { score: 3 } }]))
})

test('concurrent moves cannot hide database rows in a parent cycle', () => {
  const a = { id: 'a', pageId: 'pa', cells: { note: 'before' } }
  const b = { id: 'b', pageId: 'pb', cells: {} }
  const make = rows => ({ ...workspace(page('pa'), page('pb')), databases: [{ id: 'db', name: 'DB', fields: [], rows }] })
  const before = make([a, b])
  const device = make([{ ...a, parentRowId: 'b', cells: { note: 'local edit' } }, b])
  const cloud = make([a, { ...b, parentRowId: 'a' }])
  const merged = mergeWorkspace(before, device, cloud)
  assert.equal(merged.conflict, true)
  assert.deepEqual(merged.document.databases[0].rows.map(row => [row.id, row.parentRowId]), [['a', undefined], ['b', 'a']])
  assert.equal(merged.document.databases[0].rows[0].cells.note, 'local edit')
})

test('an offline record edit cannot bring back a database deleted from the cloud', () => {
  const host = { ...page('index'), databaseIds: ['scores'] }
  const database = { id: 'scores', name: 'Scores', fields: [], rows: [{ id: 'r', pageId: 'old', cells: { score: 1 } }] }
  const base = { ...workspace(host, page('old')), databases: [database] }
  const draft = { ...workspace(host, page('old'), page('new', [block('note', 'New offline text')])),
    databases: [{ ...database, rows: [
      { id: 'r', pageId: 'old', cells: { score: 42 } }, { id: 'added', pageId: 'new', cells: { score: 7 } },
    ] }] }
  const cloud = workspace(page('index'))
  const merged = mergeWorkspace(base, draft, cloud)
  assert.equal(merged.conflict, true)
  assert.deepEqual(merged.document.databases, [])
  assert.deepEqual(merged.document.pages.map(item => [item.id, item.databaseIds]), [['index', []], ['new', []]])
  assert.equal(merged.document.pages[1].blocks[0].content, 'New offline text')
  assert.equal(draft.databases[0].rows[0].cells.score, 42, 'the draft remains available for conflict recovery')
})

test('offline inserts retain page and database row positions after an independent cloud edit', () => {
  const a = page('a'), b = page('b'), c = page('c')
  const row = (id, value) => ({ id, pageId: id, cells: { value } })
  const make = (pages, rows) => ({ ...workspace(...pages), databases: [{ id: 'list', name: 'List', fields: [], rows }] })
  const before = make([a, b], [row('a', 1), row('b', 2)])
  const offline = make([a, c, b], [row('a', 1), row('c', 3), row('b', 2)])
  const remote = make([a, { ...b, title: 'Edited title' }], [row('a', 1), row('b', 4)])
  const result = mergeWorkspace(before, offline, remote)
  assert.equal(result.conflict, false)
  assert.deepEqual(result.document.pages.map(page => page.id), ['a', 'c', 'b'])
  assert.deepEqual(result.document.databases[0].rows.map(row => [row.id, row.cells.value]), [['a', 1], ['c', 3], ['b', 4]])
})

test('older caches without a common base recover a new page out of a trashed destination', () => {
  const parent = page('previous')
  const newPage = { ...page('offline'), parentId: 'previous' }
  const remote = workspace({ ...parent, trashed: true })
  const result = mergeWorkspace(undefined, workspace(parent, newPage), remote)
  assert.equal(result.conflict, true)
  assert.deepEqual(result.document.pages, [remote.pages[0], { ...newPage, parentId: null }])
})

test('a concurrent offline link to a permanently deleted page does not keep a stale reference', () => {
  const owner = page('owner'), deleted = page('deleted')
  const make = (pages, refs, name) => ({ ...workspace(...pages), databases: [{ id: 'database', name: 'Test',
    fields: [{ id: 'links', kind: 'relation' }, { id: 'name', kind: 'text' }],
    rows: [{ id: 'record', pageId: owner.id, cells: { links: refs, name } }],
  }] })
  const before = make([owner, deleted], [], 'Before')
  const local = make([owner, deleted], ['deleted', 'unavailable-in-this-space'], 'Before')
  const remote = make([owner], [], 'Cloud rename')
  const result = mergeWorkspace(before, local, remote)
  assert.equal(result.conflict, true)
  assert.deepEqual(result.document.databases[0].rows[0].cells, { links: ['unavailable-in-this-space'], name: 'Cloud rename' })
})

test('clearing a relation or multi-select on one device keeps only new items from the other', () => {
  const withCells = cells => ({ ...workspace(page('page')), databases: [{ id: 'database', name: 'Test',
    fields: [{ id: 'links', kind: 'relation' }, { id: 'tags', kind: 'multi-select' }],
    rows: [{ id: 'record', pageId: 'page', cells }],
  }] })
  const before = withCells({ links: ['old-project'], tags: ['old-tag'] })
  const cleared = withCells({})
  const added = withCells({ links: ['old-project', 'new-project'], tags: ['old-tag', 'new-tag'] })
  for (const [local, remote] of [[cleared, added], [added, cleared]]) {
    const result = mergeWorkspace(before, local, remote)
    assert.equal(result.conflict, false)
    assert.deepEqual(result.document.databases[0].rows[0].cells, { links: ['new-project'], tags: ['new-tag'] })
  }
})

test('concurrent moves of a single block keep the cloud position without duplicate IDs', () => {
  const moved = block('moved', 'Original')
  const section = (id, children = []) => ({ ...block(id, id), children })
  const before = workspace(page('home', [section('start', [moved]), section('left'), section('right'), block('intro', 'Before')]))
  const device = workspace(page('home', [section('start'), section('left', [moved]), section('right'), block('intro', 'Offline edit')]))
  const cloud = workspace(page('home', [section('start'), section('left'), section('right', [moved]), block('intro', 'Before')]))
  const result = mergeWorkspace(before, device, cloud)
  assert.equal(result.conflict, true)
  assert.deepEqual(result.document, workspace(page('home', [
    section('start'), section('left'), section('right', [moved]), block('intro', 'Offline edit'),
  ])))
})

test('a new nested record is reattached to its surviving ancestor when its parent is deleted during sync', () => {
  const withRows = (pages, rows) => ({ schema: 1, pages, databases: [{ id: 'database', name: 'Test', fields: [], rows }] })
  const ancestor = { id: 'grand', pageId: 'grand-page', cells: {} }
  const parent = { id: 'parent', pageId: 'parent-page', parentRowId: ancestor.id, cells: {} }
  const newRow = { id: 'new', pageId: 'new-page', parentRowId: parent.id, cells: { draft: 'new value' } }
  const before = withRows([page(ancestor.pageId), page(parent.pageId)], [ancestor, parent])
  const local = withRows([...before.pages, page(newRow.pageId)], [ancestor, parent, newRow])
  const cloud = withRows([page(ancestor.pageId)], [ancestor])
  const result = mergeWorkspace(before, local, cloud)
  assert.equal(result.conflict, true)
  assert.deepEqual(result.document.databases[0].rows, [ancestor, { ...newRow, parentRowId: ancestor.id }])
  assert.deepEqual(result.document.pages.map(page => page.id), [ancestor.pageId, newRow.pageId])
})

test('moving an unchanged paragraph to another section keeps a concurrent text edit', () => {
  const section = (id, children = []) => ({ ...block(id, id), children })
  const original = block('sentence', 'Original')
  const edited = block('sentence', 'Changed on the other device')
  const home = (left, right) => workspace(page('home', [section('left', left), section('right', right)]))
  const base = home([original], [])
  const moved = home([], [original])
  const editedInPlace = home([edited], [])
  const expected = home([], [edited])
  assert.deepEqual(mergeWorkspace(base, moved, editedInPlace).document, expected)
  assert.deepEqual(mergeWorkspace(base, editedInPlace, moved).document, expected)
})

test('cloud merge keeps independent edits to both sides of paired database relations', () => {
  const aRows = ['p1', 'p2'].map(id => ({ id, pageId: id, cells: { tasks: [] } }))
  const bRows = [{ id: 't', pageId: 't', cells: { projects: [] } }]
  const base = { ...workspace(page('p1'), page('p2'), page('t')), databases: [
    { id: 'a', name: 'Projects', fields: [{ id: 'tasks', kind: 'relation', targetDatabaseId: 'b', pairedRelationId: 'projects' }], rows: aRows },
    { id: 'b', name: 'Tasks', fields: [{ id: 'projects', kind: 'relation', targetDatabaseId: 'a', pairedRelationId: 'tasks' }], rows: bRows },
  ] }
  const link = i => {
    const row = { ...aRows[i], cells: { tasks: ['t'] } }
    const projects = { ...base.databases[0], rows: aRows.map((entry, pos) => pos === i ? row : entry) }
    return mirrorRecordRelations({ ...base, databases: [projects, base.databases[1]] }, 'a', [{ before: aRows[i], after: row }])
  }
  const result = mergeWorkspace(base, link(0), link(1))
  assert.equal(result.conflict, false)
  assert.deepEqual(result.document.databases[0].rows.map(row => row.cells.tasks), [['t'], ['t']])
  assert.deepEqual(new Set(result.document.databases[1].rows[0].cells.projects), new Set(['p1', 'p2']))
});

test('cloud merge can combine new links from an older single-link record', () => {
  const withValue = value => ({ ...workspace(page('a')), databases: [{ id: 'db', fields: [{ id: 'to', kind: 'relation' }],
    rows: [{ id: 'a', pageId: 'a', cells: { to: value } }] }] })
  const merged = mergeWorkspace(withValue('original'), withValue(['original','local']), withValue(['original','remote']))
  assert.equal(merged.conflict, false)
  assert.deepEqual(merged.document.databases[0].rows[0].cells.to, ['original','remote','local'])
});

test('closed cloud tabs merge independent drafts automatically but preserve competing drafts for recovery', () => {
  const base = workspace(page('x', [block('one', 'original')]))
  const live = workspace(page('x', [block('one', 'changed elsewhere')]), page('b'))
  const pending = [
    { at: 'first', data: workspace(base.pages[0], page('a')), queued: { id: 'tab-a', base } },
    { at: 'second', data: workspace(page('x', [block('one', 'different edit')])), queued: { id: 'tab-c', base } },
    { at: 'manual-only', data: workspace(page('manual')) },
  ]
  const result = reconcileQueuedDrafts(live, pending)
  assert.deepEqual(result.data.pages.map(page => page.id), ['x', 'b', 'a'])
  assert.deepEqual(result.conflicts, [pending[1].data])
  assert.deepEqual(result.handled, new Set(['tab-a', 'tab-c']))
  const later = { at: 'later', data: workspace(page('late')), queued: { id: 'tab-d', base } }
  const settled = settleQueuedDrafts([...pending, later], result.handled)
  assert.deepEqual(settled.slice(0, 3), pending.map(({ at, data }) => ({ at, data })))
  assert.strictEqual(settled[3], later)
  assert.strictEqual(reconcileQueuedDrafts(result.data, settled.slice(0,3)).data, result.data)
});

test('cloud deletion removes a dangling link created offline without losing its label', () => {
  const absent = page('removed')
  const host = page('host')
  const localLink = { id:'linked', type:'paragraph', content:[{ type:'listvaPageLink', props:{pageId:'removed'}, content:[{type:'text',text:'важная подпись',styles:{italic:true}}] }] }
  const outcome = mergeWorkspace(workspace(host, absent), workspace(page('host',[localLink]), absent), workspace(host))
  assert.equal(outcome.conflict, true)
  assert.deepEqual(outcome.document.pages, [page('host',[{...localLink, children:undefined,content:localLink.content[0].content}])])
});

test('sync strips a deleted page target from an independently added database template', () => {
  const title = { type: 'text', text: 'keep bold', styles: { bold: true } }
  const link = { type: 'listvaPageLink', props: { pageId: 'old' }, content: [title] }
  const db = { id: 'db', fields: [], rows: [], templates: [] }
  const base = { ...workspace(page('home'), page('old')), databases: [db] }
  const template = { id: 'new-template', blocks: [{ ...block('b', ''), content: [link] }], cells: {} }
  const local = { ...base, databases: [{ ...db, templates: [template] }] }
  const remote = { ...base, pages: [base.pages[0]] }
  const merged = mergeWorkspace(base, local, remote)
  assert.deepEqual(merged.document.pages.map(page => page.id), ['home'])
  assert.deepEqual(merged.document.databases[0].templates[0].blocks[0].content, [title])
  assert.deepEqual(template.blocks[0].content, [link])
})

test('sync keeps first-time templates and views created independently on two devices', () => {
  const db = { id: 'database', fields: [], rows: [] }
  const base = { ...workspace(page('home')), databases: [db] }
  const additions = id => ({ ...base, databases: [{ ...db,
    templates: [{ id: 'template-' + id, blocks: [], cells: {} }],
    views: [{ id: 'view-' + id, name: id }],
  }] })
  const merged = mergeWorkspace(base, additions('local'), additions('cloud'))
  assert.equal(merged.conflict, false)
  assert.deepEqual(merged.document.databases[0].templates.map(t => t.id), ['template-cloud','template-local'])
  assert.deepEqual(merged.document.databases[0].views.map(v => v.id), ['view-cloud','view-local'])
})

test('a queued draft with a conflict still syncs its independent additions', () => {
  const base = workspace(page('x',[block('b','before')]))
  const current = workspace(page('x',[block('b','committed')]),page('another'))
  const draft = workspace(page('x',[block('b','alternative')]),page('sibling-only'))
  const result = reconcileQueuedDrafts(current,[{ at:'first',data:draft,queued:{id:'sibling',base} }])
  assert.deepEqual(result.data.pages.map(p=>p.id),['x','another','sibling-only'])
  assert.equal(result.data.pages[0].blocks[0].content,'committed')
  assert.deepEqual(result.conflicts,[draft])
})
test('queued drafts without a known ancestor merge only their separate pages and keep their recovery copy', () => {
  const current = workspace(page('x',[block('b','committed')]))
  const draft = workspace(page('x',[block('b','cannot prove older')]),page('separate'))
  const result = reconcileQueuedDrafts(current,[{ at:'first',data:draft,queued:{id:'sibling-legacy'} }])
  assert.deepEqual(result.data.pages.map(p=>p.id),['x','separate'])
  assert.equal(result.data.pages[0].blocks[0].content,'committed')
  assert.deepEqual(result.conflicts,[draft])
})

test('moving an unchanged nested section preserves concurrent child changes at the new location', () => {
  const section = (id, children = []) => ({ ...block(id, id), children })
  const original = section('group', [block('child', 'Original'), block('removed', 'To remove')])
  const edited = section('group', [block('child', 'Edited'), block('added', 'New child')])
  const home = (left, right) => workspace(page('home', [section('left', left), section('right', right)]))
  const base = home([original], [])
  const moved = home([], [original])
  const editedInPlace = home([edited], [])
  const expected = home([], [edited])
  assert.deepEqual(mergeWorkspace(base, moved, editedInPlace).document, expected)
  assert.deepEqual(mergeWorkspace(base, editedInPlace, moved).document, expected)
})

test('moving an unchanged parent and moving its child elsewhere both survive sync without duplicates', () => {
  const section = (id, children = []) => ({ ...block(id, id), children })
  const child = block('child', 'Original')
  const original = section('group', [child])
  const empty = section('group')
  const home = (left, right, outside) => workspace(page('home', [section('left', left), section('right', right), section('outside', outside)]))
  const base = home([original], [], [])
  const moveParent = home([], [original], [])
  const moveChild = home([empty], [], [child])
  const expected = home([], [empty], [child])
  assert.deepEqual(mergeWorkspace(base, moveParent, moveChild).document, expected)
  assert.deepEqual(mergeWorkspace(base, moveChild, moveParent).document, expected)
})

test('opposing valid block moves do not delete both blocks by creating a parent cycle', () => {
  const section = (id, children = []) => ({ ...block(id, id), children })
  const before = workspace(page('home', [section('a'), section('b')]))
  const device = workspace(page('home', [section('b', [section('a')])]))
  const cloud = workspace(page('home', [section('a', [section('b')])]))
  const result = mergeWorkspace(before, device, cloud)
  assert.equal(result.conflict, true)
  assert.deepEqual(result.document, cloud)
})

test('opposing moves of an edited section keep independent child edits at the chosen cloud position', () => {
  const section = (id, children = []) => ({ ...block(id, id), children })
  const original = section('group', [block('one', 'A'), block('two', 'B')])
  const localEdited = section('group', [block('one', 'Local A'), block('two', 'B')])
  const cloudEdited = section('group', [block('one', 'A'), block('two', 'Cloud B')])
  const home = (origin, left, right) => workspace(page('home', [section('origin', origin), section('left', left), section('right', right)]))
  const base = home([original], [], [])
  const local = home([], [localEdited], [])
  const cloud = home([], [], [cloudEdited])
  const expected = home([], [], [section('group', [block('one', 'Local A'), block('two', 'Cloud B')])])
  assert.deepEqual(mergeWorkspace(base, local, cloud).document, expected)
})

test('all pairs of valid single-node moves in four-block trees retain each block exactly once', () => {
  const ids = ['a', 'b', 'c', 'd'], choices = [null, ...ids]
  const forests = []
  function valid(parents) {
    for (const id of ids) {
      const seen = new Set([id])
      for (let parent = parents[id]; parent !== null; parent = parents[parent]) {
        if (seen.has(parent)) return false
        seen.add(parent)
      }
    }
    return true
  }
  for (const a of choices) for (const b of choices) for (const c of choices) for (const d of choices) {
    const parents = { a, b, c, d }
    if (valid(parents)) forests.push(parents)
  }
  const make = parents => {
    const branch = parent => ids.filter(id => parents[id] === parent)
      .map(id => ({ ...block(id, id), children: branch(id) }))
    return workspace(page('home', branch(null)))
  }
  for (const base of forests) {
    const moves = forests.filter(parents => ids.filter(id => parents[id] !== base[id]).length === 1)
    for (const local of moves) for (const cloud of moves) {
      const result = mergeWorkspace(make(base), make(local), make(cloud))
      const found = []
      const walk = list => list.forEach(item => { found.push(item.id); walk(item.children ?? []) })
      walk(result.document.pages[0].blocks)
      assert.deepEqual(found.sort(), ids, JSON.stringify({ base, local, cloud }))
    }
  }
})

test('competing multi-block moves never silently discard surviving blocks', () => {
  const ids = ['a','b','c','d','e'], choices = [null,...ids], forests = []
  function valid(parents) {
    for (const id of ids) {
      const seen = new Set([id])
      for (let parent = parents[id]; parent !== null; parent = parents[parent]) {
        if (seen.has(parent)) return false
        seen.add(parent)
      }
    }
    return true
  }
  for (const a of choices) for (const b of choices) for (const c of choices) for (const d of choices) for (const e of choices) {
    const parents={a,b,c,d,e}
    if (valid(parents)) forests.push(parents)
  }
  const make = parents => {
    const branch = parent => ids.filter(id=>parents[id]===parent).map(id=>({...block(id,id),children:branch(id)}))
    return workspace(page('home',branch(null)))
  }
  let seed = 92101
  const draw = () => forests[(seed=(Math.imul(seed,1664525)+1013904223)>>>0)%forests.length]
  for (let n=0;n<15000;n++) {
    const base=draw(),local=draw(),cloud=draw()
    const result=mergeWorkspace(make(base),make(local),make(cloud))
    const found=[]
    const walk=list=>list.forEach(item=>{found.push(item.id);walk(item.children??[])})
    walk(result.document.pages[0].blocks)
    assert.deepEqual(found.sort(),ids,JSON.stringify({base,local,cloud}))
  }
})

test('complex hierarchy recovery preserves concurrent text and new blocks without reviving an unchanged deletion', () => {
  const make = (parents, texts = {}) => {
    const branch = parent => Object.keys(parents).filter(id=>parents[id]===parent)
      .map(id=>({...block(id,texts[id]??id),children:branch(id)}))
    return workspace(page('home',branch(null)))
  }
  const base = make({a:null,b:null,c:'b',d:'b',e:null,f:'d'})
  const local = make({a:null,b:'a',c:'d',d:'b',e:'c',f:'d',g:'c'}, {b:'Local B',g:'Local addition'})
  const cloud = make({a:'c',b:'e',c:null,d:null,e:null}, {e:'Cloud E'})
  const result = mergeWorkspace(base,local,cloud)
  const found = new Map()
  const visit = (blocks,parent=null) => blocks.forEach(item=>{assert.ok(!found.has(item.id));found.set(item.id,{text:item.content,parent});visit(item.children??[],item.id)})
  visit(result.document.pages[0].blocks)
  assert.deepEqual([...found.keys()].sort(),['a','b','c','d','e','g'])
  assert.equal(found.get('b').text,'Local B')
  assert.equal(found.get('e').text,'Cloud E')
  assert.equal(found.get('g').text,'Local addition')
  assert.equal(result.conflict,true)
})

test('offline table edits in several different cells merge, while overlapping cells keep recovery', () => {
  const cell = text => ({ type: 'tableCell', props: { textColor: 'default' }, content: [{ type: 'text', text, styles: {} }] })
  const make = (...values) => workspace(page('home', [{ id: 'table', type: 'table', content: { type: 'tableContent', rows: [
    { cells: values.slice(0, 3).map(cell) }, { cells: values.slice(3).map(cell) },
  ] } }]))
  const base = make('a', 'b', 'c', 'd', 'e', 'f')
  const device = make('offline a', 'b', 'c', 'offline d', 'e', 'f')
  const cloud = make('a', 'online b', 'c', 'd', 'online e', 'f')
  assert.deepEqual(mergeWorkspace(base, device, cloud), {
    document: make('offline a', 'online b', 'c', 'offline d', 'online e', 'f'), conflict: false,
  })
  assert.deepEqual(mergeWorkspace(base, device, make('overlap', 'online b', 'c', 'd', 'online e', 'f')), {
    document: make('overlap', 'online b', 'c', 'offline d', 'online e', 'f'), conflict: true,
  })
  assert.deepEqual(mergeWorkspace(base, device, make('offline a', 'online b', 'c', 'd', 'online e', 'f')), {
    document: make('offline a', 'online b', 'c', 'offline d', 'online e', 'f'), conflict: false,
  })
})
