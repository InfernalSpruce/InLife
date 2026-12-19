import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { test } from 'node:test'
import { rolldown } from 'rolldown'

const dir = await mkdtemp(join(tmpdir(), 'inlife-workspace-ui-'))
test.after(() => rm(dir, { recursive: true, force: true }))
const bundle = await rolldown({ input: { pages: './src/pageBranches.ts', records: './src/recordCopies.ts', relations: './src/relationCleanup.ts', batch: './src/recordBatch.ts' } })
await bundle.write({ dir, format: 'esm', entryFileNames: '[name].mjs', chunkFileNames: '[name]-[hash].mjs' })
await bundle.close()
const { emptyWorkspaceTrash } = await import(pathToFileURL(join(dir, 'pages.mjs')))
const { duplicateRecords } = await import(pathToFileURL(join(dir, 'records.mjs')))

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
      id: 'owners', name: 'Owners', fields: [{ id: 'link', kind: 'relation' }, { id: 'tags', kind: 'multi-select' }],
      rows: [{ id: 'owner-row', pageId: 'owner', cells: { link: originalRefs, tags: ['removed'], [marker]: JSON.stringify(originalRefs) } }],
      templates: [{ id: 'template', cells: { link: ['removed', 'still'] } }],
    }],
  }
  const changed = emptyWorkspaceTrash(model, ['removed'])
  assert.deepEqual(changed.databases[0].rows[0].cells, {
    link: ['still', 'not-imported'], tags: ['removed'], [marker]: '["still","not-imported"]',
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
