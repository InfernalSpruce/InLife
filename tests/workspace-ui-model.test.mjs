import { carryDatabaseViews } from '../src/viewLinks.ts'
import { editorBlocks, updateDateCellValue } from '../src/model.ts'
import { backlinksByPage } from '../src/backlinks.ts'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { test } from 'node:test'
import { rolldown } from 'rolldown'

const dir = await mkdtemp(join(tmpdir(), 'inlife-workspace-ui-'))
test.after(() => rm(dir, { recursive: true, force: true }))
const bundle = await rolldown({ input: { pages: './src/pageBranches.ts', records: './src/recordCopies.ts', relations: './src/relationCleanup.ts', batch: './src/recordBatch.ts', model: './src/model.ts', groups: './src/boardGroups.ts' } })
await bundle.write({ dir, format: 'esm', entryFileNames: '[name].mjs', chunkFileNames: '[name]-[hash].mjs' })
await bundle.close()
const { emptyWorkspaceTrash } = await import(pathToFileURL(join(dir, 'pages.mjs')))
const { duplicateRecords, duplicateWorkspaceItem } = await import(pathToFileURL(join(dir, 'records.mjs')))

const page = (id, title = id, parentId = null, trashed = false) => ({ id, parentId, title, trashed, blocks: [], databaseIds: [] })
const row = (id, pageId, parentRowId) => ({ id, pageId, parentRowId, cells: { draft: ['kept'] } })
const database = (id, rows) => ({ id, name: id, fields: [], rows })

test('duplicate record keeps its exact title, including an empty title', () => {
  const title = '  Repeated name  '
  const input = {
    schema: 1,
    pages: [page('a', title), page('b', title), page('c', '')],
    databases: [database('db', [row('r1', 'a'), row('r2', 'b'), row('r3', 'c')])],
  }
  const output = duplicateRecords(input, 'db', ['a', 'c'])
  assert.deepEqual(output.pages.slice(3).map(copy => copy.title), [title, ''])
  assert.equal(new Set(output.pages.map(copy => copy.id)).size, 5)
  assert.equal(output.databases[0].rows.length, 5)
  assert.notStrictEqual(output.databases[0].rows[1].cells, input.databases[0].rows[0].cells)
})

test('empty trash removes only confirmed trash branches and their database rows', () => {
  const untouched = database('untouched', [row('other', 'live')])
  const input = {
    schema: 1,
    pages: [page('live'), page('removed', 'removed', null, true), page('child', 'child', 'removed'),
      page('unconfirmed', 'unconfirmed', null, true), page('surviving-record'), page('restored')],
    databases: [database('db', [row('top', 'live'), row('gone', 'child', 'top'), row('saved', 'surviving-record', 'gone')]), untouched],
  }
  assert.strictEqual(emptyWorkspaceTrash(input, ['restored']), input)
  const output = emptyWorkspaceTrash(input, ['restored', 'removed'])
  assert.deepEqual(output.pages.map(page => page.id), ['live', 'unconfirmed', 'surviving-record', 'restored'])
  assert.deepEqual(output.databases[0].rows.map(row => [row.id, row.parentRowId]), [['top', undefined], ['saved', 'top']])
  assert.strictEqual(output.databases[1], untouched)
  assert.equal(input.pages.length, 6)
})

test('empty trash clears only relationships to confirmed pages that were permanently removed', () => {
  const marker = '!buildin-partial:link'
  const originalRefs = ['removed', 'still', 'not-imported']
  const model = { schema: 1, pages: [page('owner'), page('removed', 'removed', null, true), page('still', 'still', null, true)],
    databases: [{
      id: 'owners', name: 'Owners', fields: [{ id: 'link', kind: 'relation' }, { id: 'tags', kind: 'multi-select' },
        { id: 'total', kind: 'rollup', importedRollup: true, relationId: 'link' },
        { id: 'otherTotal', kind: 'rollup', importedRollup: true, relationId: 'other' }],
      rows: [{ id: 'owner-row', pageId: 'owner', cells: { link: originalRefs, tags: ['removed'], [marker]: JSON.stringify(originalRefs), total: 15, otherTotal: 7 } }],
      templates: [{ id: 'template', cells: { link: ['removed', 'still'] } }],
    }],
  }
  const changed = emptyWorkspaceTrash(model, ['removed'])
  assert.deepEqual(changed.databases[0].rows[0].cells, {
    link: ['still', 'not-imported'], tags: ['removed'], otherTotal: 7, [marker]: '["still","not-imported"]',
  })
  assert.deepEqual(changed.databases[0].templates[0].cells.link, ['still'])
  assert.deepEqual(model.databases[0].rows[0].cells.link, originalRefs)
})

test('restoring selected pages together keeps descendant folders attached to the restored branch', async () => {
  const { restorePages } = await import(pathToFileURL(join(dir, 'pages.mjs')))
  const pages = [page('outer', 'Outer', null, true), page('parent', 'Parent', 'outer', true),
    page('middle', 'Middle', 'parent'), page('child', 'Child', 'middle', true),
    page('still-trashed', 'Still trashed', 'parent', true), page('lifted', 'Lifted', 'still-trashed', true),
    page('orphan', 'Orphan', 'missing', true)]
  const restored = restorePages(pages, ['parent', 'child', 'lifted', 'orphan'])
  const byId = new Map(restored.map(item => [item.id, item]))
  assert.equal(byId.get('parent').parentId, null)
  assert.equal(byId.get('child').parentId, 'middle')
  assert.equal(byId.get('lifted').parentId, 'parent')
  assert.equal(byId.get('orphan').parentId, null)
  assert.equal(byId.get('outer').trashed, true)
  assert.equal(byId.get('still-trashed').trashed, true)
})

test('restoring legacy trashed pages that point at each other does not preserve a cycle', async () => {
  const { restorePages } = await import(pathToFileURL(join(dir, 'pages.mjs')))
  const restored = restorePages([page('a', 'A', 'b', true), page('b', 'B', 'a', true)], ['a', 'b'])
  assert.deepEqual(restored.map(page => [page.parentId, page.trashed]), [[null, false], [null, false]])
})

test('a bulk relation edit clears affected Buildin rollup snapshots without undo reviving stale values', async () => {
  const { changeRecordBatch, makeRecordBatch } = await import(pathToFileURL(join(dir, 'batch.mjs')))
  const link = { id: 'link', kind: 'relation' }
  const fields = [link, { id: 'total', kind: 'rollup', importedRollup: true, relationId: 'link' },
    { id: 'unrelated', kind: 'rollup', importedRollup: true, relationId: 'other' }]
  const current = { ...row('a-row', 'a'), cells: { link: ['project'], '!buildin-partial:link': '["project"]', total: 15, unrelated: 7 } }
  const untouched = { ...row('b-row', 'b'), cells: current.cells }
  const db = { ...database('db', [current, untouched]), fields }
  const workspace = { schema: 1, pages: [page('a'), page('b')], databases: [db] }
  const batch = makeRecordBatch(db, ['a'], link, 'clear')
  const result = changeRecordBatch(workspace, db.id, batch, false)
  assert.deepEqual(result.workspace.databases[0].rows[0].cells, { unrelated: 7 })
  assert.strictEqual(result.workspace.databases[0].rows[1], untouched)
  const undo = changeRecordBatch(result.workspace, db.id, batch, true)
  assert.deepEqual(undo.workspace.databases[0].rows[0].cells, { link: ['project'], unrelated: 7 })
})

test('manually changing a Buildin relation invalidates only its imported rollup snapshot', async () => {
  const { applyRecordCellEdits } = await import(pathToFileURL(join(dir, 'relations.mjs')))
  const fields = [{ id: 'link', kind: 'relation' }, { id: 'other', kind: 'relation' },
    { id: 'total', kind: 'rollup', importedRollup: true, relationId: 'link' },
    { id: 'anotherTotal', kind: 'rollup', importedRollup: true, relationId: 'other' }]
  const prior = { link: ['a'], '!buildin-partial:link': '["a"]', total: 15, anotherTotal: 7 }
  const changed = applyRecordCellEdits(fields, prior, { link: ['a', 'b'] })
  const restoredSelection = applyRecordCellEdits(fields, changed, { link: ['a'] })
  assert.deepEqual(restoredSelection, { link: ['a'], anotherTotal: 7 })
  assert.equal(prior.total, 15)
})

test('renaming a database option updates filters and group state in original and linked views', async () => {
  const { changeWorkspaceOption } = await import(pathToFileURL(join(dir, 'model.mjs')))
  const rule = { id: 'keep', fieldId: 'status', value: 'Open', operator: 'eq' }
  const otherRule = { ...rule, fieldId: 'unrelated' }
  const view = { id: 'table', filters: [rule, otherRule], filterGroups: [{ id: 'group', mode: 'any', rules: [rule] }],
    filter: { fieldId: 'status', value: 'Open' },
    boardGroup: { fieldId: 'status', hiddenKeys: ['Open'], collapsedKeys: ['Open', 'Done'] },
    boardSubgroup: { fieldId: 'unrelated', hiddenKeys: ['Open'] } }
  const choices = { id: 'status', kind: 'multi-select', options: ['Open', 'Done'] }
  const existing = { ...database('db', [{ ...row('a', 'one'), cells: { status: ['Open'] } }]), fields: [choices], views: [view] }
  const owner = { ...page('owner'), linkedViews: { db: [view], other: [view] } }
  const original = { schema: 1, pages: [owner, page('one')], databases: [existing] }
  const next = changeWorkspaceOption(original, 'db', 'status', 'Open', 'In progress', 'blue')
  assert.deepEqual(next.databases[0].rows[0].cells.status, ['In progress'])
  const updated = next.databases[0].views[0]
  assert.deepEqual(updated.filters.map(item => item.value), ['In progress', 'Open'])
  assert.equal(updated.filterGroups[0].rules[0].value, 'In progress')
  assert.equal(updated.filter.value, 'In progress')
  assert.deepEqual(updated.boardGroup.hiddenKeys, ['In progress'])
  assert.deepEqual(updated.boardGroup.collapsedKeys, ['In progress', 'Done'])
  assert.strictEqual(updated.boardSubgroup, view.boardSubgroup)
  assert.deepEqual(next.pages[0].linkedViews.db[0], updated)
  assert.strictEqual(next.pages[0].linkedViews.other, owner.linkedViews.other)
  assert.strictEqual(changeWorkspaceOption(original, 'db', 'status', 'Open', 'Done', 'blue'), original)
})

test('old date ranges normalize the end independently while preserving titles and unchanged rows', async () => {
  const { normalizeWorkspaceDates } = await import(pathToFileURL(join(dir, 'model.mjs')))
  const date = { id: 'when', kind: 'date' }
  const legacy = { ...row('a', 'one'), cells: { when: '2026-04-04|2026/04/05T12:00:00+03:00' } }
  const correct = { ...row('b', 'two'), cells: { when: '2026-04-04|2026-04-05' } }
  const existing = { ...database('db', [legacy, correct]), fields: [date] }
  const workspace = { schema: 1, pages: [page('one'), page('two')], databases: [existing] }
  const normalized = normalizeWorkspaceDates(workspace)
  assert.equal(normalized.databases[0].rows[0].cells.when, '2026-04-04|2026-04-05T12:00:00+03:00')
  assert.strictEqual(normalized.databases[0].rows[1], correct)
  assert.strictEqual(normalized.pages, workspace.pages)
  assert.strictEqual(normalizeWorkspaceDates(normalized), normalized)
})

test('links inside a table show the same backlinks as ordinary text', () => {
  const pageLink = { type: 'listvaPageLink', props: { pageId: 'target' }, content: [] }
  const link = { type: 'link', href: '#other', content: [] }
  const source = { id: 'notes', blocks: [
    { type: 'paragraph', content: 'Before table' },
    { type: 'table', content: { type: 'tableContent', rows: [
      { cells: [{ type: 'tableCell', content: [pageLink] }, [link]] },
    ] } },
    { type: 'paragraph', content: [pageLink] },
  ] }
  const result = backlinksByPage([source])
  assert.deepEqual(result.get('target'), [{ page: source, path: [1] }])
  assert.deepEqual(result.get('other'), [{ page: source, path: [1] }])
})

test('copying a favorite database record also makes a row with the original title and fields', () => {
  const page = { id: 'record', title: 'Source name', parentId: null, databaseIds: [], blocks: [], favorite: true }
  const ordinary = { ...page, id: 'note', title: 'Regular note', favorite: false }
  const row = { id: 'row', pageId: page.id, cells: { cost: 0, status: 'Completed' } }
  const before = { schema: 1, pages: [page, ordinary], databases: [{ id: 'projects', name: 'Projects', fields: [], rows: [row] }] }
  const copied = duplicateWorkspaceItem(before, page.id, 'copy-record')
  assert.equal(copied.pages.find(item => item.id === 'copy-record').title, 'Source name')
  const newRow = copied.databases[0].rows.find(item => item.pageId === 'copy-record')
  assert.ok(newRow.id !== row.id)
  assert.deepEqual(newRow.cells, row.cells)
  assert.equal(copied.pages.find(item => item.id === 'copy-record').favorite, false)
  assert.equal(duplicateWorkspaceItem(before, ordinary.id, 'copy-note').pages.find(item => item.id === 'copy-note').title, 'Regular note — копия')
})

test('editing one calendar date or clock preserves historic time and offset on the rest of the range', () => {
  const before = '2027-03-04T18:30:25+03:00|2027-03-06T09:10:00+05:00'
  assert.equal(updateDateCellValue(before, '2027-03-04', '19:45'), '2027-03-04T19:45:25+03:00|2027-03-06T09:10:00+05:00')
  assert.equal(updateDateCellValue(before, '2027-03-04', undefined, '2027-03-07'), '2027-03-04T18:30:25+03:00|2027-03-07T09:10:00+05:00')
  assert.equal(updateDateCellValue(before, '2027-03-04', '', ''), '2027-03-04')
  assert.equal(updateDateCellValue(before, '', '19:45'), '')
})

test('legacy notes with empty blocks open with a stable editable paragraph', () => {
  const empty = page('empty-note');
  assert.deepEqual(editorBlocks(empty), [{ id: 'block-empty-note-0', type: 'paragraph' }]);
  assert.deepEqual(empty.blocks, []);
  const blocks = editorBlocks(empty);
  assert.strictEqual(editorBlocks({ ...empty, blocks }), blocks);
});

test('two explicitly paired Buildin fields update the opposite side and invalidate its dependent rollup', async () => {
  const { mirrorRecordRelations } = await import(pathToFileURL(join(dir, 'relations.mjs')))
  const left = { id: 'a', name: 'Проекты', fields: [{ id: 'forward', kind: 'relation', targetDatabaseId: 'b', pairedRelationId: 'back' }], rows: [] }
  const right = { id: 'b', name: 'Задачи', fields: [
    { id: 'back', kind: 'relation', targetDatabaseId: 'a', pairedRelationId: 'forward' },
    { id: 'sum', kind: 'rollup', relationId: 'back', importedRollup: true },
    { id: 'other', kind: 'relation', targetDatabaseId: 'a' },
  ], rows: [
    { id: 'task-1', pageId: 'page-1', cells: { 'back': ['project'], '!buildin-partial:back': '["project"]', sum: 42, other: ['untouched'] } },
    { id: 'task-2', pageId: 'page-2', cells: {} },
  ] }
  const before = { id: 'p', pageId: 'project', cells: { forward: ['page-1'] } }
  const after = { ...before, cells: { forward: ['page-2', 'missing-page'] } }
  const workspace = { schema: 1, pages: [], databases: [{ ...left, rows: [after] }, right] }
  const changed = mirrorRecordRelations(workspace, 'a', [{ before, after }])
  assert.deepEqual(changed.databases[1].rows[0].cells, { back: [], '!buildin-partial:back': '[]', other: ['untouched'] })
  assert.deepEqual(changed.databases[1].rows[1].cells, { back: ['project'] })
  const unpaired = { ...workspace, databases: [workspace.databases[0], { ...right, fields: right.fields.map(field => ({ ...field, pairedRelationId: 'unmatched' })) }] }
  assert.strictEqual(mirrorRecordRelations(unpaired, 'a', [{ before, after }]), unpaired)
});

test('copy and batch undo maintain paired Buildin relations without erasing other backlinks', async () => {
  const { makeRecordBatch, changeRecordBatch } = await import(pathToFileURL(join(dir, 'batch.mjs')))
  const forward = { id: 'to', name: 'To', kind: 'relation', targetDatabaseId: 'target', pairedRelationId: 'from' }
  const projects = { id: 'source', name: 'Source', fields: [forward], rows: [
    { ...row('a-row', 'a'), cells: { to: ['b'] } }, { ...row('c-row', 'c'), cells: { to: ['b'] } },
  ] }
  const tasks = { id: 'target', name: 'Target', fields: [{ id: 'from', name: 'From', kind: 'relation', targetDatabaseId: 'source', pairedRelationId: 'to' }],
    rows: [{ ...row('b-row', 'b'), cells: { from: ['a', 'c'] } }] }
  const initial = { schema: 1, pages: ['a', 'b', 'c'].map(id => page(id)), databases: [projects, tasks] }
  const copied = duplicateRecords(initial, 'source', ['a'], undefined, 'copy-a')
  assert.deepEqual(copied.databases[1].rows[0].cells.from, ['a', 'c', 'copy-a'])
  const batch = makeRecordBatch(copied.databases[0], ['a', 'copy-a'], forward, 'clear')
  const cleared = changeRecordBatch(copied, 'source', batch, false).workspace
  assert.deepEqual(cleared.databases[1].rows[0].cells.from, ['c'])
  const restored = changeRecordBatch(cleared, 'source', batch, true).workspace
  assert.deepEqual(new Set(restored.databases[1].rows[0].cells.from), new Set(['a', 'c', 'copy-a']))
});

test('emptying trash keeps link labels and formatting but removes unreachable destinations', () => {
  const title = { type: 'text', text: 'оставить текст', styles: { bold: true } }
  const link = { type: 'listvaPageLink', props: { pageId: 'old' }, content: [title] }
  const other = { type:'link', href:'https://example.test', content:[{type:'text',text:'внешняя',styles:{}}] }
  const table = { type: 'table', content: { type:'tableContent', rows:[{cells:[{type:'tableCell',content:[link]}]}] } }
  const card = { type:'listvaSubpage', id:'card', props:{pageId:'old',label:'видимая подпись'}, children:[{ type:'paragraph',content:'дочерний текст' }] }
  const parent = { ...page('survives'), blocks: [{ type:'paragraph',content:[link,other] }, table, card] }
  const untouched = page('untouched')
  const untouchedTemplate = { id:'keep', blocks:[{ type:'paragraph', content:[other] }], cells:{} }
  const database = { id:'db', fields:[], rows:[], templates:[{ id:'t', blocks:[card, table], cells:{} }, untouchedTemplate] }
  const workspace = { schema:1, pages:[parent, untouched, page('old', 'Удаляемая', null, true)], databases:[database] }
  const cleaned = emptyWorkspaceTrash(workspace, ['old'])
  assert.deepEqual(cleaned.pages[0].blocks[0].content, [title, other])
  assert.deepEqual(cleaned.pages[0].blocks[1].content.rows[0].cells[0].content, [title])
  assert.deepEqual(cleaned.pages[0].blocks[2], { id:'card', type:'paragraph', content:'видимая подпись', children:card.children })
  assert.strictEqual(cleaned.pages[1], untouched)
  assert.deepEqual(cleaned.databases[0].templates[0].blocks, [cleaned.pages[0].blocks[2], cleaned.pages[0].blocks[1]])
  assert.strictEqual(cleaned.databases[0].templates[1], untouchedTemplate)
});

test('copy and move preserve a linked database view and never replace a destination view', () => {
  const view = { id:'view', name:'График', sorts:[{ id:'s',fieldId:'due',direction:'desc' }] }
  const source = { ...page('source'), databaseIds:['db'], linkedViews:{ db:[view] } }
  const destination = page('destination')
  const after = { ...destination, databaseIds:['db'], linkedViews:{ db:[{ id:'default',name:'Таблица' }] } }
  const existing = { ...destination, databaseIds:['db'], linkedViews:{ db:[{ id:'custom',name:'Своё' }] } }
  for(const move of [true,false]){
    const next = carryDatabaseViews(source, destination, destination, after, move)
    assert.deepEqual(next.linkedViews.db,[view])
    assert.notEqual(next.linkedViews.db[0],view)
    assert.strictEqual(carryDatabaseViews(source, destination, existing, existing, move),existing)
  }
})
test('moving an original database to a new host retains edit access to original views', () => {
  const source = { ...page('source'), databaseIds:['db'] }
  const destination = page('destination')
  const after = { ...destination, databaseIds:['db'], linkedViews:{ db:[{ id:'default',name:'Таблица' }] } }
  const withoutPlacement = page('source')
  assert.equal(carryDatabaseViews(source, withoutPlacement, destination, after, true).linkedViews.db,undefined)
  assert.strictEqual(carryDatabaseViews(source, source, destination, after, true),after)
  assert.strictEqual(carryDatabaseViews(source, source, destination, after, false),after)
})


test('removing or retargeting a relation clears only its obsolete import snapshots', async () => {
  const { changeDatabaseField } = await import(pathToFileURL(join(dir, 'relations.mjs')))
  const link = { id: 'link', kind: 'relation', targetDatabaseId: 'target' }
  const fields = [link, { id: 'total', kind: 'rollup', importedRollup: true, relationId: 'link' },
    { id: 'anotherTotal', kind: 'rollup', importedRollup: true, relationId: 'other' }]
  const cell = { link: ['a'], '!buildin-partial:link': '["a"]', total: 15, anotherTotal: 7 }
  const db = { id: 'db', fields, rows: [{ id: 'row', cells: cell }], templates: [{ id: 'template', cells: cell }] }
  for (const edit of [field => ({ ...field, targetDatabaseId: 'new' }), field => ({ ...field, kind: 'text' })]) {
    const changed = changeDatabaseField(db, 'link', edit)
    for (const entry of [...changed.rows, ...changed.templates]) assert.deepEqual(entry.cells, { link: ['a'], anotherTotal: 7 })
  }
  const removed = changeDatabaseField(db, 'link')
  for (const entry of [...removed.rows, ...removed.templates]) assert.deepEqual(entry.cells, { anotherTotal: 7 })
  const renamed = changeDatabaseField(db, 'link', field => ({ ...field, name: 'New name' }))
  assert.strictEqual(renamed.rows, db.rows)
  assert.strictEqual(renamed.templates, db.templates)
  assert.equal(cell.total, 15)
})


test('number groups sort negative and fractional values numerically without creating NaN cells', async () => {
  const { boardGroups } = await import(pathToFileURL(join(dir, 'groups.mjs')))
  const field = { id: 'value', kind: 'number' }
  const rows = [1.2, -2, 1.1, -10, 0, 'old text', undefined].map((value, i) => ({
    id: 'row-' + i, pageId: 'page-' + i, cells: { value },
  }))
  const ascending = boardGroups(rows, field, { order: 'asc' })
  const descending = boardGroups(rows, field, { order: 'desc' })
  assert.deepEqual(ascending.map(group => group.key), ['-10', '-2', '0', '1.1', '1.2', 'old text', ''])
  assert.deepEqual(descending.map(group => group.key), ['1.2', '1.1', '0', '-2', '-10', 'old text', ''])
  assert.equal(ascending.find(group => group.key === 'old text').value, 'old text')
  assert.equal(ascending.find(group => group.key === '0').value, 0)
})

test('moving a dated record on a board preserves time, timezone and duration like calendar moves', async () => {
  const { moveBoardValue } = await import(pathToFileURL(join(dir, 'groups.mjs')))
  const field = { id: 'when', kind: 'date' }
  const previous = '2026-12-30T18:15:00+03:00|2027-01-02T09:00:00+03:00'
  assert.equal(moveBoardValue(field, '2026-12-30', '2027-01-06', previous),
    '2027-01-06T18:15:00+03:00|2027-01-09T09:00:00+03:00')
  assert.equal(moveBoardValue(field, 'today', '2027-01-06', '2026-12-30T18:15:00+03:00'), '2027-01-06T18:15:00+03:00')
  assert.equal(moveBoardValue(field, '', '2027-01-06', undefined), '2027-01-06')
  assert.equal(moveBoardValue(field, 'today', '', previous), '')
  assert.deepEqual(moveBoardValue({ id: 'labels', kind: 'multi-select' }, 'a', ['c'], ['a', 'b']), ['b', 'c'])
})

test('deleting a linked calculation field invalidates only rollup snapshots that depend on it', async () => {
  const { deleteWorkspaceField } = await import(pathToFileURL(join(dir, 'relations.mjs')))
  const cost = '12345678-1234-1234-1234-123456789abc'
  const legacyCost = cost.replaceAll('-', '')
  const target = { ...database('target', [{ id: 'target-row', cells: { [cost]: 12, extra: 5 } }]),
    fields: [{ id: cost, kind: 'number' }, { id: 'extra', kind: 'number' }] }
  const link = { id: 'link', kind: 'relation', targetDatabaseId: target.id }
  const other = { ...link, id: 'other', targetDatabaseId: 'unrelated' }
  const fields = [link, other,
    { id: 'total', kind: 'rollup', importedRollup: true, relationId: link.id, rollupFieldId: legacyCost, rollupOperation: 'sum' },
    { id: 'extraTotal', kind: 'rollup', importedRollup: true, relationId: link.id, rollupFieldId: 'extra', rollupOperation: 'sum' },
    { id: 'otherTotal', kind: 'rollup', importedRollup: true, relationId: other.id, rollupFieldId: cost, rollupOperation: 'sum' },
    { id: 'count', kind: 'rollup', importedRollup: true, relationId: link.id, rollupFieldId: cost, rollupOperation: 'count' }]
  const cells = { link: ['p'], other: ['q'], total: 99, extraTotal: 7, otherTotal: 20, count: 3 }
  const source = { ...database('source', [{ id: 'source-row', cells }]), fields, templates: [{ id: 'template', cells }] }
  const untouched = database('untouched', [])
  const outerFields = [
    { id: 'toSource', kind: 'relation', targetDatabaseId: source.id },
    { id: 'combined', kind: 'rollup', importedRollup: true, relationId: 'toSource', rollupFieldId: 'total', rollupOperation: 'sum' },
    { id: 'unaffected', kind: 'rollup', importedRollup: true, relationId: 'toSource', rollupFieldId: 'extraTotal', rollupOperation: 'sum' }
  ]
  const outer = { ...database('outer', [{ id: 'outer-row', cells: { toSource: ['source-page'], combined: 150, unaffected: 14 } }]), fields: outerFields }
  const input = { databases: [target, source, untouched, outer] }
  const remove = deleteWorkspaceField
  assert.strictEqual(remove(input, target.id, 'missing').databases[1], source)
  const updated = remove(input, target.id, cost)
  assert.deepEqual(updated.databases[0].rows[0].cells, { extra: 5 })
  const expected = { link: ['p'], other: ['q'], extraTotal: 7, otherTotal: 20, count: 3 }
  assert.deepEqual(updated.databases[1].rows[0].cells, expected)
  assert.deepEqual(updated.databases[1].templates[0].cells, expected)
  assert.strictEqual(updated.databases[1].fields, fields)
  assert.strictEqual(updated.databases[2], untouched)
  assert.deepEqual(updated.databases[3].rows[0].cells, { toSource: ['source-page'], unaffected: 14 })
  assert.equal(cells.total, 99)
})
