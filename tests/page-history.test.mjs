import assert from 'node:assert/strict'
import { test } from 'node:test'
import { rolldown } from 'rolldown'
import { createPage } from '../src/model.ts'
import { addPageHistory, hasPageHistoryEdit, pageHistoryChanges, pageHistorySnapshot, restorePageHistory } from '../src/pageHistory.ts'

const block = (id, content = id, children) => ({ id, type: 'paragraph', content, children })
const page = (blocks, extra = {}) => ({ id: 'one', parentId: 'original', title: 'Page', icon: 'file', blocks, databaseIds: ['db'], ...extra })
const entry = (page, at = 1) => ({ id: 'entry-' + at, at, snapshot: pageHistorySnapshot(page) })

test('nested selective restore keeps live siblings and current page metadata', () => {
  const prior = entry(page([block('parent', 'Group', [block('one', 'old'), block('two')])]))
  const next = page([block('parent', 'Group', [block('one', 'edited'), block('new')])], { title: 'New title', parentId: 'where-it-is', trashed: true })
  const diff = pageHistoryChanges(next, prior)
  assert.deepEqual(diff.blocks.map(item => [item.id, item.kind, item.selectable]), [['one', 'changed', true], ['two', 'removed', true], ['new', 'added', true]])
  assert.equal(diff.propertiesChanged, true)
  const { page: restored, skipped } = restorePageHistory(next, prior, ['one', 'two'])
  assert.deepEqual(skipped, [])
  assert.deepEqual(restored.blocks[0].children.map(item => [item.id, item.content]), [['one', 'old'], ['two', 'two'], ['new', 'new']])
  assert.equal(restored.title, 'New title')
  assert.equal(restored.parentId, 'where-it-is')
  assert.equal(restored.trashed, true)
})

test('selective history restore can undo a title or remove a new cover without touching the blocks', () => {
  const prior = entry(page([block('one', 'Before')], { title: 'Old title', smallText: true }))
  const live = page([block('one', 'Edited')], { title: 'New title', cover: 'https://example.org/cover', parentId: 'other' })
  assert.deepEqual(pageHistoryChanges(live, prior).properties, ['title', 'cover', 'smallText'])
  const restored = restorePageHistory(live, prior, [], ['title', 'cover']).page
  assert.equal(restored.title, 'Old title')
  assert.equal(restored.cover, undefined)
  assert.equal(restored.smallText, undefined)
  assert.equal(restored.parentId, 'other')
  assert.strictEqual(restored.blocks, live.blocks)
  assert.strictEqual(restorePageHistory(restored, prior, [], ['title', 'cover']).page, restored)
  assert.equal(restorePageHistory(live, prior, ['one'], ['smallText']).page.smallText, true)
})

test('moves whose old parent is missing require full restore without changing page routing or database membership', () => {
  const prior = entry(page([block('a', 'A', [block('move')]), block('b')]))
  const next = page([block('b', 'B', [block('move')])], { title: 'Renamed', parentId: 'different', trashed: true, databaseIds: ['db2'] })
  const diff = pageHistoryChanges(next, prior)
  assert.equal(diff.blocks.find(item => item.id === 'move').selectable, false)
  assert.deepEqual(restorePageHistory(next, prior, ['move']).skipped, ['move'])
  const restored = restorePageHistory(next, prior).page
  assert.deepEqual(restored.blocks, prior.snapshot.blocks)
  assert.equal(restored.title, 'Page')
  assert.equal(restored.parentId, 'different')
  assert.equal(restored.trashed, true)
  assert.deepEqual(restored.databaseIds, ['db2'])
})

test('selective positional restore moves an unchanged block back without losing live children or text', () => {
  const prior = entry(page([block('left', 'Left', [block('anchor'), block('move', 'Text', [block('child', 'Old child')])]), block('right')]))
  const next = page([block('left', 'Left edited', [block('anchor'), block('new')]),
    block('right', 'Right edited', [block('stay'), block('move', 'Text', [block('child', 'New child')])])])
  const change = pageHistoryChanges(next, prior).blocks.find(item => item.id === 'move')
  assert.equal(change.kind, 'moved')
  assert.equal(change.selectable, true)
  const { page: restored, skipped } = restorePageHistory(next, prior, ['move'])
  assert.deepEqual(skipped, [])
  assert.deepEqual(restored.blocks[0].children.map(item => item.id), ['anchor', 'move', 'new'])
  assert.equal(restored.blocks[0].children[1].children[0].content, 'New child')
  assert.deepEqual(restored.blocks[1].children.map(item => item.id), ['stay'])
  assert.equal(restored.blocks[1].content, 'Right edited')
})

test('selective history restore puts reordered siblings back without moving new or unselected blocks', () => {
  const initial = ['a', 'b', 'c', 'd', 'e'].map(id => block(id))
  const prior = entry(page([block('group', 'Group', initial)]))
  const current = [block('c', 'c', [block('new-child')]), block('e'), block('a'), block('new'), block('b'), block('d')]
  const live = page([block('group', 'Group', current)])
  const diff = pageHistoryChanges(live, prior)
  assert.deepEqual(diff.blocks.filter(change => change.kind === 'moved').map(change => change.id), ['c', 'e'])
  const selected = restorePageHistory(live, prior, ['c'])
  assert.deepEqual(selected.skipped, [])
  assert.deepEqual(selected.page.blocks[0].children.map(item => item.id), ['e', 'a', 'new', 'b', 'c', 'd'])
  assert.strictEqual(selected.page.blocks[0].children[4], current[0])
  for (const ids of [['e', 'c'], ['c', 'e']]) {
    const restored = restorePageHistory(live, prior, ids)
    assert.deepEqual(restored.skipped, [])
    assert.deepEqual(restored.page.blocks[0].children.map(item => item.id), ['a', 'new', 'b', 'c', 'd', 'e'])
  }
})

test('a positional restore cannot move a block under its current descendant', () => {
  const prior = entry(page([block('ancestor', 'Heading', [block('moved')])]))
  const next = page([block('moved', 'moved', [block('ancestor', 'Heading')])])
  const change = pageHistoryChanges(next, prior).blocks.find(item => item.id === 'moved')
  assert.equal(change.selectable, false)
  assert.deepEqual(restorePageHistory(next, prior, ['moved']).skipped, ['moved'])
})

test('selective restore reverts an edited block in its new parent without moving it or rewinding its children', () => {
  const prior = entry(page([block('a', 'A', [block('move', 'Before', [block('child', 'Earlier child')])]), block('b')]))
  const next = page([block('a', 'A'), block('b', 'B', [block('move', 'After', [block('child', 'Current child')])])])
  const change = pageHistoryChanges(next, prior).blocks.find(item => item.id === 'move')
  assert.equal(change.kind, 'moved')
  assert.equal(change.selectable, true)
  const { page: restored, skipped } = restorePageHistory(next, prior, ['move'])
  assert.deepEqual(skipped, [])
  assert.equal(restored.blocks[0].children, undefined)
  assert.deepEqual(restored.blocks[1].children, [block('move', 'Before', [block('child', 'Current child')])])
})

test('history retains the pre-typing snapshot, bounds old entries, and stores restores separately', () => {
  let timeline = addPageHistory(undefined, entry(page([block('one')]), 1000), 'edit')
  timeline = addPageHistory(timeline, entry(page([block('one', 'typing')]), 1700), 'edit')
  assert.deepEqual(timeline.entries.map(item => item.at), [1000])
  timeline = addPageHistory(timeline, entry(page([block('one', 'latest')]), 1800), 'restore')
  timeline = addPageHistory(timeline, entry(page([block('one', 'after restore')]), 2000), 'edit')
  assert.deepEqual(timeline.entries.map(item => item.at), [2000, 1800, 1000])
  for (let n = 1; n <= 35; n++) timeline = addPageHistory(timeline, entry(page([]), 2000 + n * 5000), 'edit')
  assert.equal(timeline.entries.length, 25)
  assert.equal(timeline.entries[0].at, 177000)
  assert.equal(hasPageHistoryEdit(page([], { parentId: 'a' }), page([], { parentId: 'b' })), false)
})

test('restoring an already identical page is a no-op and keeps the original object', () => {
  const snapshot = page([block('one', 'Same text')], { title: 'Same title' })
  const live = structuredClone(snapshot)
  assert.strictEqual(restorePageHistory(live, entry(snapshot)).page, live)
})

test('history ignores property order differences after a round trip', () => {
  const blockWithStyles = props => ({ ...block('one'), props })
  const before = page([blockWithStyles({ textColor: 'red', backgroundColor: 'blue' })])
  const after = page([blockWithStyles({ backgroundColor: 'blue', textColor: 'red' })])
  assert.equal(hasPageHistoryEdit(before, after), false)
  assert.deepEqual(pageHistoryChanges(after, entry(before)).blocks, [])
})

test('slow storage does not collapse edits made at different times into the same history entry', async () => {
  const bundle = await rolldown({
    input: './src/pageHistoryStore.ts',
    plugins: [{
      name: 'memory history store',
      resolveId: request => request === './storage' ? '\0test-history-store' : null,
      load: id => id === '\0test-history-store' ? `
        const values = new Map();
        export const readLocal = async (_store, key) => values.get(key);
        export const updateWorkspaceValue = async (key, update) => { values.set(key, update(values.get(key))); };
      ` : null,
    }],
  })
  const { output } = await bundle.generate({ format: 'es', codeSplitting: false })
  await bundle.close()
  const { recordPageHistory, readPageHistory } = await import('data:text/javascript;base64,' + Buffer.from(output[0].code).toString('base64'))
  const first = Date.now() - 4000, second = first + 3000
  const original = page([block('one', 'First')]), edited = page([block('one', 'Second')]), latest = page([block('one', 'Third')])
  await recordPageHistory('fixture', original, edited, 'edit', first)
  await recordPageHistory('fixture', edited, latest, 'edit', second)
  const versions = await readPageHistory('fixture', original.id)
  assert.deepEqual(versions.map(version => [version.at, version.snapshot.blocks[0].content]), [[second, 'Second'], [first, 'First']])
})

test('a late history write does not hide the chronologically newest version', () => {
  const newcomer = entry(page([block('one', 'recent')]), 10000)
  const late = entry(page([block('one', 'earlier')]), 5000)
  const original = addPageHistory(undefined, newcomer, 'restore')
  const history = addPageHistory(original, late, 'edit')
  assert.deepEqual(history.entries.map(item => item.at), [10000, 5000])
  assert.equal(history.lastAt, 10000)
  assert.equal(history.lastKind, 'restore')
})

test('selective history identifies a changed child inside a synced block', () => {
  const sync = content => ({ id: 'sync', type: 'listvaSynced', props: { syncId: 'group' }, children: [block('child', content)] })
  const before = entry(page([sync('old'), block('regular', 'old')]))
  const live = page([sync('new'), block('regular', 'new')])
  const changes = pageHistoryChanges(live, before).blocks
  assert.equal(changes.find(change => change.id === 'child')?.insideSyncedBlock, true)
  assert.equal(changes.find(change => change.id === 'regular')?.insideSyncedBlock, false)
})

test('editor defaults and equivalent inline representations do not create false history edits', () => {
  const schema = {
    paragraph: { content: 'inline', propSchema: { textColor: { default: 'default' }, textAlignment: { default: 'left' } } },
  }
  const old = page([{ id: 'plain', type: 'paragraph', content: 'Same' },
    { id: 'changed', type: 'paragraph', content: 'Text' }])
  const textRun = value => [{ type: 'text', text: value, styles: {} }]
  const current = page([{ id: 'plain', type: 'paragraph', content: textRun('Same'), props: { textColor: 'default', textAlignment: 'left' }, children: [] },
    { id: 'changed', type: 'paragraph', content: textRun('Text'), props: { textColor: 'red', textAlignment: 'left' }, children: [] }])
  const entryBefore = entry(old)
  assert.deepEqual(pageHistoryChanges(current, entryBefore, schema).blocks.map(change => change.id), ['changed'])
  const restored = restorePageHistory(current, entryBefore, ['changed'], [], schema).page
  assert.strictEqual(restored.blocks[0], current.blocks[0])
  assert.equal(hasPageHistoryEdit(old, restored, schema), false)
  assert.strictEqual(restorePageHistory(restored, entryBefore, undefined, [], schema).page, restored)
})

test('the first editor serialization does not count default table and code settings as edits', async () => {
  const { BlockNoteEditor, BlockNoteSchema, createCodeBlockSpec, defaultBlockSpecs } = await import('@blocknote/core')
  const schema = BlockNoteSchema.create({ blockSpecs: { ...defaultBlockSpecs, codeBlock: createCodeBlockSpec({ defaultLanguage: 'text' }) } })
  const original = page([
    { id: 'code', type: 'codeBlock', props: { language: 'javascript' }, content: 'const x = 1;\nconst y = 2;' },
    { id: 'table', type: 'table', content: { type: 'tableContent', rows: [{ cells: ['a', 'b'] }] } },
  ])
  const rendered = page(BlockNoteEditor.create({ schema, initialContent: original.blocks }).document)
  assert.deepEqual(pageHistoryChanges(rendered, entry(original), schema.blockSchema).blocks, [])
  const table = rendered.blocks[1]
  const resized = page([rendered.blocks[0], { ...table, content: { ...table.content, columnWidths: [120, undefined] } }])
  assert.deepEqual(pageHistoryChanges(resized, entry(original), schema.blockSchema).blocks.map(change => change.id), ['table'])
})

test('history distinguishes text beyond the preview from an actual formatting-only edit', () => {
  const long = 'a'.repeat(450)
  const before = page([block('body', long + 'old'), { ...block('formatted', 'text'), props: { textColor: 'blue' } }])
  const after = page([block('body', long + 'new'), { ...block('formatted', 'text'), props: { textColor: 'red' } }])
  assert.deepEqual(pageHistoryChanges(after, entry(before)).blocks.map(change => [change.id, change.contentChanged]), [
    ['body', true], ['formatted', false],
  ])
})

test('the first edit of a new note can be restored without replacing the whole page', async () => {
  const { BlockNoteEditor, BlockNoteSchema, defaultBlockSpecs } = await import('@blocknote/core')
  const schema = BlockNoteSchema.create({ blockSpecs: defaultBlockSpecs })
  const created = createPage(null, 'Untitled note')
  const editor = BlockNoteEditor.create({ schema, initialContent: created.blocks })
  editor.updateBlock(editor.document[0], { content: 'First note' })
  const current = { ...created, blocks: editor.document }
  const previous = entry(created)
  const diff = pageHistoryChanges(current, previous, schema.blockSchema)
  assert.equal(diff.requiresFullRestore, false)
  assert.deepEqual(diff.blocks.map(item => [item.kind, item.selectable]), [['changed', true]])
  const restored = restorePageHistory(current, previous, [diff.blocks[0].id], [], schema.blockSchema)
  assert.equal(hasPageHistoryEdit(created, restored.page, schema.blockSchema), false)
})

test('opening an old inline reference with default attributes is not a history edit', () => {
  const schema = { paragraph: { content:'inline',propSchema:{} } }
  const link = (props,content) => ({ type:'listvaPageLink',props,content })
  const before = page([block('reference',[link({pageId:'target'},'Page title')])])
  const reopened = page([block('reference',[link({pageId:'target',keepInline:false},[{type:'text',text:'Page title',styles:{}}])])])
  const actual = page([block('reference',[link({pageId:'target',keepInline:true},[{type:'text',text:'Page title',styles:{}}])])])
  assert.equal(hasPageHistoryEdit(before,reopened,schema),false)
  assert.equal(hasPageHistoryEdit(before,actual,schema),true)
  const styled = page([block('reference',[link({pageId:'target'},[{type:'text',text:'Page title',styles:{bold:true}}])])])
  assert.equal(hasPageHistoryEdit(before,styled,schema),true)
  assert.deepEqual(pageHistoryChanges(reopened,entry(before),schema).blocks,[])
})
