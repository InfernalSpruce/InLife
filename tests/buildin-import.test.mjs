import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { test } from 'node:test'
import { rolldown } from 'rolldown'
import { strToU8, zipSync } from 'fflate'

const directory = await mkdtemp(join(tmpdir(), 'inlife-buildin-'))
const bundle = await rolldown({
  input: { direct: './src/buildinDirect.ts', archive: './src/buildinImport.ts', workspace: './src/workspaceBlocks.ts' },
  plugins: [{ name: 'ignore-css', resolveId: id => id.endsWith('.css') ? '\0empty-css' : null, load: id => id === '\0empty-css' ? 'export {}' : null }],
  platform: 'node',
  onLog(level, log, handler) { if (log.code !== 'MODULE_LEVEL_DIRECTIVE') handler(level, log) },
})
await bundle.write({ dir: directory, format: 'esm', intro: 'import.meta.env = {};', entryFileNames: '[name].mjs', chunkFileNames: '[name]-[hash].mjs' })
await bundle.close()
globalThis.window = globalThis; globalThis.IntersectionObserver = class {}; globalThis.ResizeObserver = class {};
const { connectBuildin, searchBuildinPages, readBuildinSelection, buildinPageFromLink, directBuildinFileCount, saveDirectBuildinFiles } = await import(pathToFileURL(join(directory, 'direct.mjs')))
const { buildinSpaceId, mergeBuildinWorkspace, readBuildinArchive } = await import(pathToFileURL(join(directory, 'archive.mjs')))
const { prepareWorkspaceBlocks } = await import(pathToFileURL(join(directory, 'workspace.mjs')))
test.after(() => rm(directory, { recursive: true, force: true }))

const id = n => '00000000-0000-4000-8000-' + String(n).padStart(12, '0')
const root = id(1), child = id(2)
const page = { id: root, name: 'Root', database: false }
const source = { id: id(3), name: 'Test workspace', roots: [page] }
const fragment = (n, value) => ({ id: id(n), type: 'paragraph', paragraph: { rich_text: [{ plain_text: value }] } })
const list = results => ({ results, has_more: false })

function bridge(reply, latency = () => 0) {
  const commands = []
  const webview = new EventTarget()
  webview.postMessage = value => {
    const { id, action, args } = JSON.parse(value.slice('inlife:buildin:'.length))
    commands.push({ action, args })
    const response = reply(action, args)
    const emit = () => webview.dispatchEvent(new MessageEvent('message', { data: { id, ...response } }))
    const wait = latency(action, args)
    if (wait) setTimeout(emit, wait)
    else queueMicrotask(emit)
  }
  globalThis.window = Object.assign(Object.create(globalThis), { inlifePortableUpdates: true, chrome: { webview } })
  return commands
}

test('resumes a rate-limited cursor without rereading earlier pages or duplicating blocks', async () => {
  let rejected = false
  const calls = bridge((action, args) => {
    if (action === 'buildin_get_page') return { data: { id: args.page_id, title: 'Root' } }
    assert.equal(action, 'buildin_get_block_children')
    if (!args.start_cursor) return { data: { results: [fragment(10, 'first')], has_more: true, next_cursor: 'cursor-A' } }
    assert.equal(args.start_cursor, 'cursor-A')
    if (!rejected) { rejected = true; return { error: 'HTTP 429', status: 429 } }
    return { data: list([fragment(11, 'second')]) }
  })
  await assert.rejects(readBuildinSelection(source, new Set([root]), () => {}), { status: 429 })
  const archive = await readBuildinSelection(source, new Set([root]), () => {})
  assert.deepEqual(archive.pages[0].blocks.map(block => block.content[0].text), ['first', 'second'])
  assert.deepEqual(calls.map(call => call.args.start_cursor ?? call.action), ['buildin_get_page', 'buildin_get_block_children', 'cursor-A', 'cursor-A'])
  await readBuildinSelection(source, new Set([root]), () => {})
  assert.equal(calls.length, 7, 'a successful import does not leave a stale cache')
})

test('pausing a Buildin read keeps the completed cursor without preparing a partial import', async () => {
  const controller = new AbortController()
  const calls = bridge((action, args) => {
    if (action === 'buildin_get_page') return { data: { id: args.page_id, title: 'Root' } }
    assert.equal(action, 'buildin_get_block_children')
    if (!args.start_cursor) {
      controller.abort()
      return { data: { results: [fragment(10, 'first')], has_more: true, next_cursor: 'cursor-A' } }
    }
    assert.equal(args.start_cursor, 'cursor-A')
    return { data: list([fragment(11, 'second')]) }
  })
  await assert.rejects(readBuildinSelection(source, new Set([root]), () => {}, controller.signal), { name: 'AbortError' })
  assert.equal(calls.length, 2)
  const archive = await readBuildinSelection(source, new Set([root]), () => {}, new AbortController().signal)
  assert.deepEqual(archive.pages[0].blocks.map(block => block.content[0].text), ['first', 'second'])
  assert.deepEqual(calls.map(call => call.args.start_cursor ?? call.action), ['buildin_get_page', 'buildin_get_block_children', 'cursor-A'])
})

test('loads allowed pages with a clear warning for inaccessible child pages', async () => {
  bridge((action, args) => {
    if (action === 'buildin_get_page') {
      return args.page_id === child ? { error: 'Forbidden', status: '403' } : { data: { id: root, title: 'Root' } }
    }
    return { data: list([{ id: child, type: 'child_page', child_page: { title: 'Child' } }, fragment(10, 'retained')]) }
  })
  const archive = await readBuildinSelection(source, new Set([root]), () => {})
  assert.equal(archive.pages.length, 1)
  assert.equal(archive.pages[0].blocks[0].content[0].text, 'retained')
  assert.match(archive.warnings.join(' '), /нет доступа/)
})

test('an old interrupted Buildin read does not mix cached content with a fresh import', async t => {
  let now = 100_000, request = 0, gatewayDown = true
  t.mock.method(Date, 'now', () => now)
  bridge((action, args) => {
    if (action === 'buildin_get_page') { request++; return { data: { id: root, title: 'Root' } } }
    if (!args.start_cursor) return { data: { results: [fragment(10, gatewayDown ? 'Old text' : 'New text')], has_more: true, next_cursor: 'cursor-A' } }
    return gatewayDown ? { error: 'Unavailable', status: 503 } : { data: list([fragment(11, 'Second')]) }
  })
  await assert.rejects(readBuildinSelection(source, new Set([root]), () => {}), { status: 503 })
  now += 16 * 60_000
  gatewayDown = false
  const archive = await readBuildinSelection(source, new Set([root]), () => {})
  assert.equal(request, 2)
  assert.deepEqual(archive.pages[0].blocks.map(block => block.content[0].text), ['New text', 'Second'])
})

test('keeps already read blocks when a later cursor is denied', async () => {
  bridge((action, args) => {
    if (action === 'buildin_get_page') return { data: { id: root, title: 'Root' } }
    return args.start_cursor ? { error: 'Forbidden', status: 403 }
      : { data: { results: [fragment(10, 'first')], has_more: true, next_cursor: 'cursor-A' } }
  })
  const archive = await readBuildinSelection(source, new Set([root]), () => {})
  assert.equal(archive.pages[0].blocks[0].content[0].text, 'first')
  assert.match(archive.warnings.join(' '), /нет доступа/)
})

test('reimport completes a verified partial prefix without replacing edits or restored deletions', async () => {
  let denied = true
  bridge((action, args) => {
    if (action === 'buildin_get_page') return { data: { id: root, title: 'Root' } }
    if (!args.start_cursor) return { data: { results: [fragment(10, 'first')], has_more: true, next_cursor: 'cursor-A' } }
    return denied ? { error: 'Forbidden', status: 403 } : { data: list([fragment(11, 'second')]) }
  })
  const partial = await readBuildinSelection(source, new Set([root]), () => {})
  const imported = mergeBuildinWorkspace({ schema: 1, pages: [], databases: [] }, partial)
  denied = false
  const full = await readBuildinSelection(source, new Set([root]), () => {})
  const updated = mergeBuildinWorkspace(imported, full)
  assert.deepEqual(updated.pages[0].blocks.map(block => block.content[0].text), ['first', 'second'])
  assert.strictEqual(updated.pages[0].blocks[0], imported.pages[0].blocks[0])
  assert.equal(updated.pages[0].buildinPartialPrefix, undefined)
  assert.strictEqual(mergeBuildinWorkspace(updated, full), updated)
  const renamed = { ...imported, pages: [{ ...imported.pages[0], title: 'Local title' }] }
  assert.equal(mergeBuildinWorkspace(renamed, full).pages[0].title, 'Local title')
  for (const localBlocks of [[], [{ type: 'paragraph', content: 'My new text' }]]) {
    const edited = { ...imported, pages: [{ ...imported.pages[0], blocks: localBlocks, title: 'Local title' }] }
    assert.strictEqual(mergeBuildinWorkspace(edited, full), edited)
  }
  const changedAtSource = { ...full, pages: [{ ...full.pages[0], blocks: [{ type: 'paragraph', content: 'Remote edit' }, full.pages[0].blocks[1]] }] }
  assert.strictEqual(mergeBuildinWorkspace(imported, changedAtSource), imported)
})

test('reports expired authentication rather than an empty permitted directory', async () => {
  bridge(action => action === 'connect' ? { data: { id: source.id } } : { error: 'Expired login', status: 401 })
  await assert.rejects(connectBuildin(), { status: 401 })
  bridge(action => action === 'connect' ? { data: { id: source.id } } : { error: 'Forbidden', status: 403 })
  assert.deepEqual((await connectBuildin()).roots, [])
})

test('stops on an invalid/repeated pagination cursor', async () => {
  bridge(action => action === 'buildin_get_page' ? { data: { id: root, title: 'Root' } }
    : { data: { results: [], has_more: true, next_cursor: 'repeated' } })
  await assert.rejects(readBuildinSelection(source, new Set([root]), () => {}), /курсор/)
})

const archiveFile = raw => new File([zipSync({ 'manifest.json': strToU8(raw) })], 'buildin.zip')
test('ZIP validates the manifest and reimport preserves destination edits', async () => {
  const pageId = 'buildin-' + 'a'.repeat(64)
  const data = { format: 'listva-buildin-1', space: { id: source.id, name: 'Workspace' },
    pages: [{ id: pageId, title: 'Imported', parentId: null, databaseIds: [], blocks: [] }], databases: [], attachments: [] }
  const { archive } = await readBuildinArchive(archiveFile(JSON.stringify(data)))
  const original = { schema: 1, pages: [], databases: [] }
  const imported = mergeBuildinWorkspace(original, archive)
  assert.equal(imported.pages[0].title, 'Imported')
  imported.pages[0] = { ...imported.pages[0], title: 'Edited locally' }
  assert.strictEqual(mergeBuildinWorkspace(imported, archive), imported)
  assert.notEqual(await buildinSpaceId(archive), await buildinSpaceId({ ...archive, space: { id: id(4), name: 'Another' } }))
  await assert.rejects(buildinSpaceId({ ...archive, space: { id: 'buildin-selected-pages', name: 'Selected' } }), /укажите конкретное пространство/)
  await assert.rejects(readBuildinArchive(archiveFile('{')), /manifest\.json/)
  await assert.rejects(readBuildinArchive(archiveFile('null')), /не является архивом/)
  const repeated = (await readBuildinArchive(archiveFile(JSON.stringify({ ...data, pages: [data.pages[0], data.pages[0]] })))).archive
  assert.equal(repeated.pages.length, 1)
  assert.match(repeated.warnings.join(' '), /объединены/)
  await assert.rejects(readBuildinArchive(archiveFile(JSON.stringify({ ...data, pages: [data.pages[0], { ...data.pages[0], title: 'Different content' }] }))), /с одним идентификатором/)
})

test('prepared ZIP validates record templates and attachment declarations before import', async () => {
  const template = { id: 'template', name: 'Шаблон', title: 'Запись', cells: {}, blocks: [{ type: 'paragraph' }] }
  const database = { id: 'buildin-' + 'a'.repeat(64), name: 'База', fields: [], rows: [], templates: [template] }
  const attachment = { id: 'a'.repeat(64), name: 'Фото', mime: 'image/png', size: 1 }
  const base = { format: 'listva-buildin-1', pages: [], attachments: [attachment], databases: [database] }
  const inspect = input => readBuildinArchive(archiveFile(JSON.stringify(input)))
  assert.deepEqual((await inspect(base)).archive.databases[0].templates, [template])
  for (const templates of [[null], [template, template], [{ ...template, blocks: [{ type: 'unknownExample' }] }], [{ ...template, cells: { tags: ['один', 2] } }]]) {
    await assert.rejects(inspect({ ...base, databases: [{ ...database, templates }] }), /повреждён шаблон записи базы/)
  }
  await assert.rejects(inspect({ ...base, databases: [{ ...database, rows: [{ id:'invalid', pageId:'fixture', cells:{ value:{ unexpected:true } } }] }] }), /повреждены поля или записи/)
  await assert.rejects(inspect({ ...base, attachments: [attachment, attachment] }), /повторяющиеся вложения/)
})

test('maps rich text, code, formula, media, page links, layout and containers to native InLife blocks', async () => {
  const part = (text, annotations = {}, href = null) => ({ plain_text: text, annotations, href })
  const block = (n, type, value, has_children = false) => ({ id: id(n), type, [type]: value, has_children })
  const paragraph = block(10, 'paragraph', {
    rich_text: [part('Текст', { bold: true, strikethrough: true, text_color: 'blue', background_color: 'light_yellow' }),
      part(' ссылка', { italic: true }, 'https://example.org/about'), part(' обычный', {}, 'javascript:noop')],
    text_color: 'red', background_color: 'light_blue',
  })
  const testPage = { ...source, roots: [page, { id: child, name: 'Child', database: false }] }
  bridge((action, args) => {
    if (action === 'buildin_get_page') return { data: { id: args.page_id, title: args.page_id === child ? 'Child' : 'Root' } }
    if (action === 'buildin_get_mind_map') return { data: { title: [part('Карта')], nodes: [{
      rich_text: [part('Ветка')], children: [{ rich_text: [part('Внук')], children: [] }],
    }] } }
    assert.equal(action, 'buildin_get_block_children')
    if (args.block_id === id(24)) return { data: list([
      block(40, 'table_row', { cells: [[part('Ячейка', { underline: true }, 'https://example.org/row')], [part('Заголовок')]] }),
      block(41, 'table_row', { cells: [[part('Значение')]] }),
    ]) }
    if (args.block_id === id(25)) return { data: list([
      block(42, 'column', { width_ratio: 1, children: [block(45, 'paragraph', { rich_text: [part('Слева')] })] }),
      block(43, 'column', { width_ratio: 2, children: [block(46, 'paragraph', { rich_text: [part('Справа')] })] }),
    ]) }
    if (args.block_id !== root) return { data: list([]) }
    return { data: list([paragraph,
      block(11, 'heading_2', { rich_text: [part('Второй')], is_toggleable: true }),
      block(12, 'bulleted_list_item', { rich_text: [part('Маркер')] }),
      block(13, 'numbered_list_item', { rich_text: [part('Номер')] }),
      block(14, 'to_do', { checked: true, rich_text: [part('Сделано')] }),
      block(15, 'quote', { rich_text: [part('Цитата')] }),
      block(16, 'code', { language: 'C++', rich_text: [part('int x = 1;')] }),
      block(17, 'callout', { icon: { emoji: '🔥' }, rich_text: [part('Важно')], background_color: 'orange' }),
      block(18, 'divider', {}), block(19, 'toggle', { rich_text: [part('Свернуть')] }),
      block(20, 'equation', { expression: 'x^2' }),
      block(21, 'bookmark', { url: 'https://example.org/', caption: [part('Закладка')] }),
      block(22, 'embed', { url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ' }),
      block(23, 'image', { external: { url: 'https://example.org/a.png' }, caption: [part('Фото')] }),
      block(24, 'table', { table_width: 2, has_column_header: true, has_row_header: true }, true),
      block(25, 'column_list', {}, true),
      block(26, 'link_to_page', { page_id: child, title: 'Ссылка' }),
      block(27, 'file', { external: { url: 'https://example.org/a.pdf' }, name: 'PDF' }),
      block(28, 'folder', { name: 'Папка', children: [block(47, 'file', { external: { url: 'https://example.org/b.pdf' } })] }),
      block(29, 'template', { name: 'Шаблон' }),
      block(30, 'synced_block', { synced_from: null, children: [block(48, 'paragraph', { rich_text: [part('Общее')] })] }),
      block(31, 'synced_block', { synced_from: { block_id: id(30) }, children: [block(49, 'paragraph', { rich_text: [part('Общее')] })] }),
      block(32, 'child_mind_map', { mind_map_id: id(33) }),
      block(34, 'file', { name: 'Закрытый PDF', type: 'file', file: { url: 'https://example.org/temporary' } }),
      block(35, 'link_page', { page_id: id(999) }),
    ]) }
  })
  const archive = await readBuildinSelection(testPage, new Set([root, child]), () => {})
  const blocks = archive.pages.find(p => p.title === 'Root').blocks
  assert.deepEqual(blocks.map(b => b.type), ['paragraph', 'heading', 'bulletListItem', 'numberedListItem',
    'checkListItem', 'quote', 'codeBlock', 'listvaCallout', 'divider', 'toggleListItem', 'listvaFormula',
    'listvaBookmark', 'video', 'image', 'table', 'listvaColumns', 'paragraph', 'file', 'toggleListItem',
    'toggleListItem', 'listvaSynced', 'listvaSynced', 'listvaSubpage', 'paragraph', 'paragraph'])
  assert.deepEqual(blocks[0].props, { textColor: 'red', backgroundColor: 'blue' })
  assert.deepEqual(blocks[0].content[0].styles, { bold: true, strike: true, textColor: 'blue', backgroundColor: 'yellow' })
  assert.equal(blocks[0].content[1].href, 'https://example.org/about')
  assert.equal(blocks[0].content[2].type, 'text')
  assert.equal(blocks[1].props.isToggleable, true)
  assert.equal(blocks[4].props.checked, true)
  assert.equal(blocks[6].props.language, 'cpp')
  assert.equal(blocks[7].props.icon, '🔥')
  assert.equal(blocks[10].content, 'x^2')
  assert.equal(blocks[13].props.caption, 'Фото')
  assert.equal(blocks[14].content.headerCols, 1)
  assert.equal(blocks[14].content.headerRows, 1)
  assert.equal(blocks[14].content.rows[0].cells[0].content[0].content[0].styles.underline, true)
  assert.equal(blocks[14].content.rows[1].cells[1].content.length, 0)
  assert.deepEqual(JSON.parse(blocks[15].props.widths), [10, 20])
  assert.equal(blocks[15].children[1].children[0].content[0].text, 'Справа')
  const childId = archive.pages.find(p => p.title === 'Child').id
  assert.equal(blocks[16].content[0].props.pageId, childId)
  assert.equal(blocks[20].props.syncId, blocks[21].props.syncId)
  const mindMap = archive.pages.find(p => p.title === 'Карта')
  assert.equal(blocks[22].props.pageId, mindMap.id)
  assert.equal(mindMap.parentId, archive.pages.find(p => p.title === 'Root').id)
  assert.equal(mindMap.blocks[0].children[0].children[0].content[0].text, 'Внук')
  assert.equal(blocks[23].content[0].href, 'https://buildin.ai/docs/' + root)
  assert.equal(blocks[24].content[0].href, 'https://buildin.ai/docs/' + id(999))
  assert.match(archive.warnings.join(' '), /без постоянного адреса/)
  const imported = mergeBuildinWorkspace({ schema: 1, pages: [], databases: [] }, archive)
  assert.equal(imported.pages[0].blocks[16].type, 'listvaSubpage')
})


for (const relationList of ['results', 'relation']) test('imports related databases and paginates a relation list in ' + relationList, async () => {
  const peopleDb = id(200), tasksDb = id(201)
  const person = id(202), task1 = id(203), task2 = id(204)
  const people = { id: peopleDb, name: 'Люди', database: true }
  const tasks = { id: tasksDb, name: 'Задачи', database: true }
  const mockSource = { ...source, roots: [people, tasks] }
  const titleField = { id: 'legacy-title', type: 'title', name: 'Название' }
  const personFields = {
    'Текущая подпись': titleField,
    'Связь': { id: 'tasks', type: 'relation', relation: { database_id: tasksDb } },
    'Итого': { id: 'total', type: 'rollup', rollup: { relation_property_id: 'tasks', rollup_property_id: 'hours', function: 'sum' } },
  }
  const taskFields = { 'Имя': titleField, 'Часы': { id: 'hours', type: 'number', number: { format: 'number' } } }
  const commands = bridge((action, args) => {
    if (action === 'buildin_get_database') return { data: { title: args.database_id === peopleDb ? 'Люди' : 'Задачи',
      properties: args.database_id === peopleDb ? personFields : taskFields } }
    if (action === 'buildin_list_database_views') return { data: list([]) }
    if (action === 'buildin_get_page_property') {
      const row = value => ({ id: 'tasks', type: 'relation', relation: { id: value } })
      return args.start_cursor ? { data: { [relationList]: [relationList === 'relation' ? task2 : row(task2)], has_more: false } }
        : { data: { [relationList]: [row(task1)], has_more: true, next_cursor: 'relations-2' } }
    }
    assert.equal(action, 'buildin_query_database')
    const record = (id, value) => ({ id, has_children: false, properties: {
      Name: { type: 'title', title: [{ plain_text: id }], id: 'legacy-title' },
      ...value,
    } })
    if (args.database_id === peopleDb) return { data: list([record(person, {
      'Старое название': { type: 'relation', id: 'tasks', relation: [{ id: task1 }], has_more: true },
      'Итого': { type: 'rollup', id: 'total', rollup: { type: 'number', number: 7 } },
    })]) }
    return { data: list([record(task1, { 'Часы': { type: 'number', id: 'hours', number: 3 } }),
      record(task2, { 'Часы': { type: 'number', id: 'hours', number: 4 } })]) }
  })
  const archive = await readBuildinSelection(mockSource, new Set([peopleDb, tasksDb]), () => {})
  const peopleSet = archive.databases[0], taskSet = archive.databases[1]
  assert.equal(peopleSet.fields.find(f => f.id === 'tasks').targetDatabaseId, taskSet.id)
  assert.deepEqual(peopleSet.rows[0].cells.tasks, taskSet.rows.map(row => row.pageId))
  assert.equal(peopleSet.fields.find(f => f.id === 'total').rollupOperation, 'sum')
  assert.equal(peopleSet.rows[0].cells.total, 7)
  assert.equal(peopleSet.sourceTitleFieldId, 'legacy-title')
  assert.ok(commands.some(command => command.args.start_cursor === 'relations-2'))
  assert.equal(archive.warnings.length, 0)
})


test('ZIP and repeated import preserve exact Chinese, mixed and copy-like titles', async () => {
  const pid = n => 'buildin-' + String(n).repeat(64)
  const make = (id, title) => ({ id, title, parentId: null, databaseIds: [], blocks: [] })
  const archive = { format: 'listva-buildin-1', pages: [make(pid(1), '副本副本Подготовка'),
    make(pid(2), '副本工作计划'), make(pid(3), 'Русский 中文'), make(pid(4), 'Подготовка'),
    make(pid(5), '副本 — 2026: Проекты'), make(pid(6), '副本 — 📅 План'), make(pid(7), '副本 2026')],
    databases: [{ id: pid(8), name: '副本 Data 中文', fields: [], rows: [] }], attachments: [] }
  const parsed = (await readBuildinArchive(archiveFile(JSON.stringify(archive)))).archive
  assert.deepEqual(parsed.pages.map(p => p.title), archive.pages.map(p => p.title))
  assert.equal(parsed.databases[0].name, archive.databases[0].name)
  const fresh = mergeBuildinWorkspace({ schema: 1, pages: [], databases: [] }, parsed)
  assert.deepEqual(fresh.pages.map(p => p.title), archive.pages.map(p => p.title))
  assert.equal(fresh.databases[0].name, archive.databases[0].name)
  const current = { schema: 1, pages: [{ ...archive.pages[0], blocks: [{ type: 'paragraph', content: 'Local note' }] },
    make(pid(2), 'Моё переименование')], databases: [] }
  const merged = mergeBuildinWorkspace(current, parsed)
  assert.equal(merged.pages[0].title, archive.pages[0].title)
  assert.deepEqual(merged.pages[0].blocks, current.pages[0].blocks)
  assert.equal(merged.pages[1].title, 'Моё переименование')
  assert.equal(merged.pages.length, 7)
  assert.strictEqual(mergeBuildinWorkspace(merged, parsed), merged)
  const invalid = new File([zipSync({ 'manifest.json': new Uint8Array([0x7b, 0xff, 0x7d]) })], 'broken.zip')
  await assert.rejects(readBuildinArchive(invalid), /кодировка/)
})

test('one inline database appears only at its source placement and repeated rows keep stable IDs', async () => {
  const dbId = id(401), rowId = id(402)
  const mockSource = { ...source, roots: [{ id: dbId, name: '副本 DB', database: true }, page] }
  const record = { id: rowId, has_children: false, title: '错误标题', properties: {
    title: { id: 'title', type: 'title', title: [{
      type: 'text', plain_text: '错误标题', text: { content: '副本Проект' },
    }] },
  } }
  bridge((action, args) => {
    if (action === 'buildin_get_database') return { data: { title: '副本 DB', is_inline: true, properties: {} } }
    if (action === 'buildin_list_database_views') return { data: list([]) }
    if (action === 'buildin_query_database') return { data: list([record, record]) }
    if (action === 'buildin_get_page') return { data: { id: args.page_id, title: '副本 Root' } }
    assert.equal(action, 'buildin_get_block_children')
    return { data: list([{ id: id(403), type: 'child_database', child_database: { database_id: dbId, title: 'DB' } },
      { id: id(404), type: 'child_database', child_database: { database_id: dbId, title: 'DB' } }]) }
  })
  const archive = await readBuildinSelection(mockSource, new Set([root, dbId]), () => {})
  const parent = archive.pages.find(p => p.title === '副本 Root')
  assert.equal(archive.pages.length, 2)
  assert.equal(archive.pages.find(p => p.title === '副本Проект').parentId, parent.id)
  assert.equal(archive.databases[0].name, '副本 DB')
  assert.equal(archive.databases[0].rows.length, 1)
  assert.equal(parent.blocks.length, 1)
  assert.equal(parent.blocks[0].props.databaseId, archive.databases[0].id)
})

test('explicitly selecting a child and its parent preserves one nested page', async () => {
  const mockSource = { ...source, roots: [{ id: child, name: 'Child', database: false }, page] }
  bridge((action, args) => {
    if (action === 'buildin_get_page') return { data: { id: args.page_id, title: args.page_id === child ? '工作计划' : 'Русский 中文' } }
    return { data: list(args.block_id === root ? [{ id: id(610), type: 'child_page', child_page: { page_id: child } }] : []) }
  })
  const archive = await readBuildinSelection(mockSource, new Set([root, child]), () => {})
  assert.equal(archive.pages.length, 2)
  assert.equal(archive.pages.find(p => p.title === '工作计划').parentId, archive.pages.find(p => p.title === 'Русский 中文').id)
})


test('full workspace follows the paginated sidebar folder hierarchy even without child_page blocks', async () => {
  const section = id(701), folder = id(702), leaf = id(703), nextFolder = id(704)
  const node = (id, name, page_type, parent, has_children) =>
    ({ object: 'page', id, title: name, page_type, parent: parent ? { type: 'page_id', page_id: parent } : { type: 'workspace' }, has_children })
  const titles = {
    [section]: node(section, 'Раздел', 'page', undefined, true),
    [folder]: node(folder, 'Внутренняя папка', 'folder', section, true),
    [leaf]: node(leaf, 'Вложенная страница', 'page', folder, false),
    [nextFolder]: node(nextFolder, 'Папка на второй странице каталога', 'folder', section, false),
  }
  const routeLog = bridge((action, args) => {
    switch (action) {
      case 'connect': return { data: { id: source.id } }
      case 'buildin_list_workspace_directory': return { data: { team: list([titles[section], titles[folder]]), shared: list([]), private: list([]) } }
      case 'buildin_get_page': return { data: titles[args.page_id] }
      case 'buildin_get_block_children': return { data: list(args.block_id === section
        ? [{ id: id(705), type: 'folder', folder: { page_id: nextFolder } }] : []) }
      case 'buildin_list_pages':
        if (args.parent_id === section) return args.start_cursor ? { data: list([titles[nextFolder]]) }
          : { data: { results: [titles[folder]], has_more: true, next_cursor: 'folder-cursor' } }
        if (args.parent_id === folder) return { data: list([titles[leaf]]) }
        if (args.parent_id === nextFolder) return { data: list([]) }
        break
    }
    assert.fail('Unexpected Buildin action: ' + action)
  })
  const chosen = await connectBuildin()
  assert.deepEqual(chosen.roots.map(node => node.id), [section])
  const archive = await readBuildinSelection(chosen, new Set([section]), () => {})
  const byTitle = new Map(archive.pages.map(p => [p.title, p]))
  assert.equal(archive.pages.length, 4)
  assert.equal(byTitle.get('Внутренняя папка').parentId, byTitle.get('Раздел').id)
  assert.equal(byTitle.get('Вложенная страница').parentId, byTitle.get('Внутренняя папка').id)
  assert.equal(byTitle.get('Папка на второй странице каталога').parentId, byTitle.get('Раздел').id)
  assert.ok(routeLog.some(command => command.args.start_cursor === 'folder-cursor'))
  assert.deepEqual(byTitle.get('Раздел').blocks.map(block => block.type), ['listvaSubpage'])
})

test('selected-page connection imports only the resources exposed by the granted scope', async () => {
  const outside = id(801), folder = id(802), leaf = id(803)
  const allowed = {
    [folder]: { id: folder, title: 'Выбранная папка', page_type: 'folder', parent: { page_id: outside } },
    [leaf]: { id: leaf, title: 'Страница', page_type: 'page', parent: { page_id: folder } },
  }
  const log = bridge((action, args) => {
    switch (action) {
      case 'connect': return { data: { restricted: true } }
      case 'buildin_search': return { data: list(Object.values(allowed)) }
      case 'buildin_get_page': return { data: allowed[args.page_id] }
      case 'buildin_get_block_children': return { data: list([]) }
      case 'buildin_list_pages': return { error: 'Разрешены только выбранные страницы', status: 403 }
    }
    assert.fail('Unexpected Buildin action: ' + action)
  })
  const chosen = await connectBuildin()
  assert.equal(chosen.restricted, true)
  assert.deepEqual(chosen.roots.map(node => node.id), [folder])
  const archive = await readBuildinSelection(chosen, new Set([folder]), () => {})
  assert.equal(archive.pages.length, 2)
  assert.equal(archive.pages[1].parentId, archive.pages[0].id)
  assert.ok(!log.some(command => Object.values(command.args).includes(outside)))
})

for (const status of [501, 503, 'malformed']) test('selected-page connection can import by link when search returns ' + status, async () => {
  const mock = { id: root, title: 'Разрешённая страница' }
  bridge((action, args) => {
    if (action === 'connect') return { data: { restricted: true } }
    if (action === 'inlife_buildin_list_roots') return { error: 'Unsupported', status: 501 }
    if (action === 'buildin_search') return status === 'malformed' ? { data: { has_more: false } } : { error: 'Search unavailable', status }
    if (action === 'buildin_get_page' && args.page_id === root) return { data: mock }
    if (action === 'buildin_list_pages' && args.parent_id === root) return { error: 'Unsupported tool', status: 501 }
    if (action === 'buildin_get_block_children' && args.block_id === root) return { data: list([fragment(10, 'Разрешённый текст')]) }
    if (action === 'buildin_get_page' || action === 'buildin_get_database') return { error: 'No permission', status: 403 }
    assert.fail('Unexpected Buildin action: ' + action)
  })
  const chosen = await connectBuildin()
  assert.equal(chosen.restricted, true)
  assert.equal(chosen.searchIncomplete, status !== 501)
  assert.deepEqual(chosen.roots, [])
  const authorized = await buildinPageFromLink('https://buildin.ai/docs/' + root)
  const archive = await readBuildinSelection({ ...chosen, roots: [authorized] }, new Set([root]), () => {})
  assert.equal(archive.pages[0].blocks[0].content[0].text, 'Разрешённый текст')
  await assert.rejects(buildinPageFromLink(id(999)), /нет доступа/)
})


test('imports database rows when a selected-page grant does not advertise optional views', async () => {
  const db = id(39), row = id(40)
  const selected = { ...source, restricted: true, roots: [{ id: db, name: 'Projects', database: true }] }
  bridge((action) => {
    if (action === 'buildin_get_database') return { data: { id: db, title: 'Projects', properties: {} } }
    if (action === 'buildin_list_database_views') return { error: 'Helper unavailable', status: 501 }
    assert.equal(action, 'buildin_query_database')
    return { data: list([{ id: row, title: 'Retained row', has_children: false }]) }
  })
  const archive = await readBuildinSelection(selected, new Set([db]), () => {})
  assert.equal(archive.databases[0].rows.length, 1)
  assert.ok(archive.pages.some(page => page.title === 'Retained row'))
  assert.match(archive.warnings.join(' '), /Projects/)
})

test('rejects a cyclic ZIP hierarchy without discarding valid deep nesting', async () => {
  const page = (letter, parentId) => ({ id: 'buildin-' + letter.repeat(64), title: letter, parentId, databaseIds: [], blocks: [] })
  const a = page('a', null), b = page('b', a.id), c = page('c', b.id)
  const data = { format: 'listva-buildin-1', databases: [], attachments: [] }
  const parse = pages => readBuildinArchive(archiveFile(JSON.stringify({ ...data, pages })))
  assert.equal((await parse([c, b, a])).archive.pages.length, 3)
  await assert.rejects(parse([{ ...a, parentId: c.id }, b, c]), /циклическ/)
})

test('reimport fills newly discovered properties on existing rows without touching local fields', () => {
  const pageId = 'buildin-' + 'e'.repeat(64)
  const dbId = 'buildin-' + 'd'.repeat(64)
  const pages = [{ id: pageId, title: 'Record', parentId: null, databaseIds: [], blocks: [] }]
  const fields = [{ id: 'existing', name: 'Existing', kind: 'text' }]
  const make = cells => ({ id: 'row', pageId, cells })
  const original = { schema: 1, pages, databases: [{ id: dbId, name: 'Test', fields, rows: [make({ existing: '' })] }] }
  const archive = { format: 'listva-buildin-1', pages, attachments: [], databases: [{
    id: dbId, name: 'Test', fields: [...fields, { id: 'count', name: 'Count', kind: 'number' },
      { id: 'enabled', name: 'Enabled', kind: 'checkbox' }, { id: 'linked', name: 'Linked', kind: 'relation' }],
    rows: [make({ existing: 'from source', count: 0, enabled: false, linked: [pageId],
      '!buildin-partial:linked': JSON.stringify([pageId]) })],
  }] }
  const result = mergeBuildinWorkspace(original, archive)
  assert.deepEqual(result.databases[0].rows[0].cells, { existing: '', count: 0, enabled: false, linked: [pageId],
    '!buildin-partial:linked': JSON.stringify([pageId]) })
  assert.strictEqual(mergeBuildinWorkspace(result, archive), result)
})

test('imports inline table rows without a secondary read and deduplicates compact row IDs', async () => {
  const part = text => ({ plain_text: text, annotations: { bold: true } })
  const row = { id: id(82), type: 'table_row', table_row: { cells: [[part('Kept')]] } }
  const commands = bridge((action, args) => {
    if (action === 'buildin_get_page') return { data: { id: root, title: 'Root' } }
    if (args.block_id !== root) return { error: 'Read unavailable', status: 403 }
    return { data: list([{ id: id(81), type: 'table', table: { table_width: 1, children: [row, { ...row, id: row.id.replaceAll('-', '') }] } }]) }
  })
  const archive = await readBuildinSelection(source, new Set([root]), () => {})
  const table = archive.pages[0].blocks[0]
  assert.equal(table.type, 'table')
  assert.equal(table.content.rows.length, 1)
  assert.deepEqual(table.content.rows[0].cells[0].content[0], { type: 'text', text: 'Kept', styles: { bold: true } })
  assert.equal(commands.length, 2)
})

test('reimporting Buildin UUID variants keeps local columns, values and view placements', () => {
  const localId = id(190), incomingId = localId.replaceAll('-', '')
  const existing = { id: 'database', name: 'Existing', fields: [{ id: localId, name: 'Моя метка', kind: 'text' }],
    rows: [{ id: 'old', pageId: 'oldpage', cells: { [localId]: 'Моя правка' } }] }
  const current = { schema: 1, pages: [], databases: [existing] }
  const incoming = { ...existing, fields: [{ id: incomingId, name: 'Buildin', kind: 'text' }], rows: [
    { id: 'old', pageId: 'oldpage', cells: { [incomingId]: 'Original' } },
    { id: 'new', pageId: 'newpage', cells: { [incomingId]: 'New' } },
  ], views: [{ id: 'list', name: 'List', fieldOrder: [incomingId], columnWidths: { [incomingId]: 180 },
    filters: [{ id: 'test-filter', fieldId: incomingId, operator: 'contains', value: 'New' }] }] }
  const archive = { format: 'listva-buildin-1', pages: [], attachments: [], databases: [incoming] }
  const result = mergeBuildinWorkspace(current, archive).databases[0]
  assert.deepEqual(result.fields, existing.fields)
  assert.deepEqual(result.rows.map(row => row.cells), [{ [localId]: 'Моя правка' }, { [localId]: 'New' }])
  assert.deepEqual(result.views[0].fieldOrder, [localId])
  assert.deepEqual(result.views[0].columnWidths, { [localId]: 180 })
  assert.equal(result.views[0].filters[0].fieldId, localId)
})

test('reimport fills previously unavailable views without replacing any configured local views', () => {
  const database = { id: 'database', name: 'Test', fields: [], rows: [], views: [] }
  const current = { schema: 1, pages: [], databases: [database] }
  const views = [{ id: 'buildin-calendar', name: 'Calendar', layout: 'calendar' }]
  const archive = { format: 'listva-buildin-1', pages: [], attachments: [], databases: [{ ...database, views }] }
  const imported = mergeBuildinWorkspace(current, archive)
  assert.deepEqual(imported.databases[0].views, views)
  const custom = { ...current, databases: [{ ...database, views: [{ id: 'default', name: 'Edited locally' }] }] }
  assert.strictEqual(mergeBuildinWorkspace(custom, archive), custom)
})

test('reimport completes a marked partial relation only if the local selection is unchanged', () => {
  const marker = '!buildin-partial:linked'
  const fields = [{ id: 'linked', kind: 'relation', name: 'Linked', targetDatabaseId: 'target' }]
  const make = cells => ({ id: 'row', pageId: 'page', cells })
  const database = { id: 'database', name: 'Test', fields, rows: [make({ linked: ['a'], [marker]: '["a"]' })] }
  const current = { schema: 1, pages: [], databases: [database] }
  const archive = { format: 'listva-buildin-1', pages: [], attachments: [],
    databases: [{ ...database, rows: [make({ linked: ['a', 'b'] })] }] }
  assert.deepEqual(mergeBuildinWorkspace(current, archive).databases[0].rows[0].cells, { linked: ['a', 'b'] })
  const edited = { ...current, databases: [{ ...database, rows: [make({ linked: ['manual'], [marker]: '["a"]' })] }] }
  assert.strictEqual(mergeBuildinWorkspace(edited, archive), edited)
  const stillPartial = { ...archive, databases: [{ ...database, rows: [make({ linked: ['a', 'b'], [marker]: '["a","b"]' })] }] }
  assert.strictEqual(mergeBuildinWorkspace(current, stillPartial), current)
})

test('keeps already read relation references when a later page is denied', async () => {
  const dbId = id(101), row = id(102), first = id(103), extra = id(104)
  const selected = { ...source, roots: [{ id: dbId, name: 'Records', database: true }] }
  bridge((action, args) => {
    if (action === 'buildin_get_database') return { data: { title: 'Records', properties: {
      Linked: { id: 'linked', name: 'Linked', type: 'relation', relation: { database_id: dbId } },
    } } }
    if (action === 'buildin_list_database_views') return { data: list([]) }
    if (action === 'buildin_get_page_property') return args.start_cursor
      ? { error: 'Forbidden', status: 403 }
      : { data: { results: [{ type: 'relation', relation: { id: extra } }], has_more: true, next_cursor: 'links-next' } }
    assert.equal(action, 'buildin_query_database')
    return { data: list([{ id: row, title: 'Record', has_children: false, properties: {
      Linked: { id: 'linked', type: 'relation', relation: [{ id: first }], has_more: true },
    } }]) }
  })
  const archive = await readBuildinSelection(selected, new Set([dbId]), () => {})
  const cells = archive.databases[0].rows[0].cells
  assert.equal(cells.linked.length, 2)
  assert.equal(cells['!buildin-partial:linked'], JSON.stringify(cells.linked))
  assert.match(archive.warnings.join(' '), /неполную связь/)
})

test('compact Buildin links between imported lesson pages become internal links', async () => {
  const picked = { ...source, roots: [page, { id: child, name: 'Lesson', database: false }] }
  bridge((action, args) => {
    if (action === 'buildin_get_page') return { data: { id: args.page_id, title: args.page_id === child ? 'Lesson' : 'Root' } }
    assert.equal(action, 'buildin_get_block_children')
    return { data: list(args.block_id === child ? [] : [{
      id: id(66), type: 'paragraph', paragraph: { rich_text: [{ plain_text: 'Lesson',
        href: 'https://buildin.ai/docs/' + child.replaceAll('-', '') + '?from=page' }] },
    }]) }
  })
  const archive = await readBuildinSelection(picked, new Set([root, child]), () => {})
  const link = archive.pages.find(page => page.title === 'Root').blocks[0].content[0]
  assert.equal(link.type, 'listvaPageLink')
  assert.equal(link.props.pageId, archive.pages.find(page => page.title === 'Lesson').id)
})

test('a summary duplicate in the shared catalog cannot turn a database into a page', async () => {
  const dbId = id(110)
  bridge((action) => {
    if (action === 'connect') return { data: { id: source.id } }
    assert.equal(action, 'buildin_list_workspace_directory')
    return { data: {
      team: list([{ id: dbId, object: 'database', title: 'Projects' }]),
      shared: list([{ id: dbId, object: 'page' }]),
      private: list([]),
    } }
  })
  const chosen = await connectBuildin()
  assert.equal(chosen.roots.length, 1)
  assert.equal(chosen.roots[0].name, 'Projects')
  assert.equal(chosen.roots[0].database, true)
})

test('links inside a table point to the imported local lesson and keep cell formatting', async () => {
  const mock = { ...source, roots: [page, { id: child, name: 'Lesson', database: false }] }
  bridge((action, args) => {
    if (action === 'buildin_get_page') return { data: { id: args.page_id, title: args.page_id === child ? 'Lesson' : 'Root' } }
    return { data: list(args.block_id === child ? [] : [{ id: id(111), type: 'table', table: { children: [
      { id: id(112), type: 'table_row', table_row: { cells: [[{ plain_text: 'Lesson', annotations: { bold: true },
        href: 'https://buildin.ai/docs/' + child }]] } },
    ] } }]) }
  })
  const archive = await readBuildinSelection(mock, new Set([root, child]), () => {})
  const inline = archive.pages.find(page => page.title === 'Root').blocks[0].content.rows[0].cells[0].content[0]
  assert.equal(inline.type, 'listvaPageLink')
  assert.equal(inline.props.pageId, archive.pages.find(page => page.title === 'Lesson').id)
  assert.equal(inline.content[0].styles.bold, true)
})

test('overlapping pages of database views do not create duplicate view tabs', async () => {
  const dbId = id(120), viewId = id(121)
  const mock = { ...source, roots: [{ id: dbId, name: 'Records', database: true }] }
  bridge((action, args) => {
    if (action === 'buildin_get_database') return { data: { title: 'Records', properties: {} } }
    if (action === 'buildin_list_database_views') {
      const first = { id: viewId, title: 'All', type: 'table' }
      return args.start_cursor ? { data: list([first, { id: id(122), title: 'Calendar', type: 'calendar' }]) }
        : { data: { results: [first], has_more: true, next_cursor: 'view-cursor' } }
    }
    assert.equal(action, 'buildin_query_database')
    return { data: list([]) }
  })
  const archive = await readBuildinSelection(mock, new Set([dbId]), () => {})
  assert.deepEqual(archive.databases[0].views.map(view => view.name), ['All', 'Calendar'])
})

test('Buildin block links and mentions accept compact target IDs without a URL', async () => {
  const mock = { ...source, roots: [page, { id: child, name: 'Lesson', database: false }] }
  const compact = child.replaceAll('-', '')
  bridge((action, args) => {
    if (action === 'buildin_get_page') return { data: { id: args.page_id, title: args.page_id === child ? 'Lesson' : 'Root' } }
    return { data: list(args.block_id === child ? [] : [
      { id: id(130), type: 'paragraph', paragraph: { rich_text: [{ plain_text: 'Lesson', type: 'mention',
        mention: { type: 'page', page: { id: compact } } }] } },
      { id: id(131), type: 'link_to_page', link_to_page: { page_id: compact, title: 'Lesson' } },
    ]) }
  })
  const archive = await readBuildinSelection(mock, new Set([root, child]), () => {})
  const target = archive.pages.find(page => page.title === 'Lesson').id
  const importedBlocks = archive.pages.find(page => page.title === 'Root').blocks
  assert.equal(importedBlocks[0].content[0].props.keepInline, true)
  assert.equal(importedBlocks[1].content[0].props.keepInline, false)
  for (const block of importedBlocks) {
    assert.equal(block.content[0].type, 'listvaPageLink')
    assert.equal(block.content[0].props.pageId, target)
  }
})

test('direct import preserves Buildin page timestamps, authors and public image decoration', async () => {
  bridge(action => {
    if (action === 'buildin_get_page') return { data: { id: root, title: 'Lesson',
      created_time: '2026-04-09T08:00:00.000Z', last_edited_time: '2026-04-09T09:30:00.000Z',
      created_by: { id: id(51), name: 'Author' }, last_edited_by: { id: id(52) },
      icon: { type: 'external', external: { url: 'https://example.test/icon.png' } },
      cover: { type: 'external', external: { url: 'https://example.test/cover.png' } },
    } }
    return { data: list([]) }
  })
  const archive = await readBuildinSelection(source, new Set([root]), () => {})
  const imported = archive.pages[0]
  assert.equal(imported.createdAt, '2026-04-09T08:00:00.000Z')
  assert.equal(imported.editedAt, '2026-04-09T09:30:00.000Z')
  assert.equal(imported.createdBy, 'Author')
  assert.equal(imported.editedBy, undefined)
  assert.equal(imported.icon, 'image:https://example.test/icon.png')
  assert.equal(imported.cover, 'https://example.test/cover.png')
})

test('a database page uses the detailed Buildin title when discovery only had a placeholder', async () => {
  const dbId = id(145)
  const mock = { ...source, roots: [{ id: dbId, name: 'Без названия', database: true }] }
  bridge(action => {
    if (action === 'buildin_get_database') return { data: { title: 'Расписание занятий', properties: {} } }
    return { data: list([]) }
  })
  const archive = await readBuildinSelection(mock, new Set([dbId]), () => {})
  assert.equal(archive.databases[0].name, 'Расписание занятий')
  assert.equal(archive.pages[0].title, 'Расписание занятий')
})

test('legacy archived Buildin children and records stay out of an ordinary import', async () => {
  const dbId = id(150), first = id(151), archived = id(152)
  const mock = { ...source, roots: [page, { id: dbId, name: 'Records', database: true }] }
  bridge((action, args) => {
    if (action === 'buildin_get_page') return { data: args.page_id === archived
      ? { id: archived, title: 'Archived child', archived: true } : { id: root, title: 'Root' } }
    if (action === 'buildin_get_block_children') return { data: list(args.block_id === root ? [
      { id: archived, type: 'child_page', child_page: { title: 'Archived child' } },
      { ...fragment(153, 'Archived text'), archived: true }, fragment(154, 'Kept'),
    ] : []) }
    if (action === 'buildin_get_database') return { data: { title: 'Records', properties: {} } }
    if (action === 'buildin_list_database_views') return { data: list([]) }
    return { data: list([{ id: first, title: 'Kept row', has_children: false }, { id: id(155), title: 'Archived row', archived: true, has_children: false }]) }
  })
  const archive = await readBuildinSelection(mock, new Set([root, dbId]), () => {})
  assert.deepEqual(archive.pages.find(page => page.title === 'Root').blocks.map(block => block.content[0].text), ['Kept'])
  assert.deepEqual(archive.databases[0].rows.map(row => row.id), [first])
  assert.equal(archive.pages.some(page => page.title.startsWith('Archived')), false)
})

test('a malformed nested block in a Buildin ZIP is rejected before the editor opens it', async () => {
  const pageId = 'buildin-' + 'e'.repeat(64)
  const manifest = blocks => archiveFile(JSON.stringify({ format: 'listva-buildin-1',
    pages: [{ id: pageId, title: 'Imported', icon: 'file', parentId: null, databaseIds: [], blocks }],
    databases: [], attachments: [],
  }))
  const valid = { type: 'paragraph', children: [{ type: 'paragraph', content: 'Nested' }] }
  assert.equal((await readBuildinArchive(manifest([valid]))).archive.pages[0].blocks[0].children[0].content, 'Nested')
  await assert.rejects(readBuildinArchive(manifest([{ type: 'paragraph', children: [null] }])), /повреждён блок/)
  await assert.rejects(readBuildinArchive(manifest([{ type: 'not-in-schema' }])), /повреждён блок/)
})

test('a Buildin ZIP cannot make database records disappear inside a nested-record cycle', async () => {
  const database = 'buildin-' + 'a'.repeat(64), pageA = 'buildin-' + 'b'.repeat(64), pageB = 'buildin-' + 'c'.repeat(64)
  const pages = [pageA, pageB].map((id, index) => ({ id, parentId: null, databaseIds: [], title: 'Row ' + index, icon: 'file', blocks: [] }))
  const rows = [{ id: 'a', pageId: pageA, parentRowId: 'b', cells: {} }, { id: 'b', pageId: pageB, parentRowId: 'a', cells: {} }]
  const parse = rows => readBuildinArchive(archiveFile(JSON.stringify({ format: 'listva-buildin-1',
    pages, databases: [{ id: database, name: 'DB', fields: [], rows }], attachments: [],
  })))
  assert.equal((await parse([rows[0], { ...rows[1], parentRowId: undefined }])).archive.databases[0].rows.length, 2)
  await assert.rejects(parse(rows), /циклическая вложенность записей/)
})

test('malformed nested database fields and rows show an import error rather than a runtime exception', async () => {
  const valid = { id: 'buildin-' + 'a'.repeat(64), name: 'Records', fields: [], rows: [] }
  const parse = database => readBuildinArchive(archiveFile(JSON.stringify({ format: 'listva-buildin-1',
    pages: [], attachments: [], databases: [database] })))
  await assert.rejects(parse({ ...valid, fields: [null] }), /В архиве/)
  await assert.rejects(parse({ ...valid, rows: [null] }), /В архиве/)
})

test('temporary Buildin gateway failure resumes from the last successful page', async () => {
  let failed = false
  const calls = bridge((action, args) => {
    if (action === 'buildin_get_page') return { data: { id: root, title: 'Root' } }
    if (!args.start_cursor) return { data: { results: [fragment(10, 'first')], has_more: true, next_cursor: 'gateway-next' } }
    if (!failed) { failed = true; return { error: 'Gateway timeout', status: 504 } }
    return { data: list([fragment(11, 'second')]) }
  })
  await assert.rejects(readBuildinSelection(source, new Set([root]), () => {}), { status: 504 })
  const archive = await readBuildinSelection(source, new Set([root]), () => {})
  assert.deepEqual(archive.pages[0].blocks.map(block => block.content[0].text), ['first', 'second'])
  assert.deepEqual(calls.map(call => call.args.start_cursor ?? call.action), [
    'buildin_get_page', 'buildin_get_block_children', 'gateway-next', 'gateway-next',
  ])
})

test('private Buildin database attachments retain their name and a link to the source record', async () => {
  const dbId = id(159), rowId = id(160)
  const mock = { ...source, roots: [{ id: dbId, name: 'Files', database: true }] }
  bridge(action => {
    if (action === 'buildin_get_database') return { data: { title: 'Files', properties: {
      Files: { type: 'files', id: 'files', name: 'Files' },
    } } }
    if (action === 'buildin_list_database_views') return { data: list([]) }
    return { data: list([{ id: rowId, title: 'Handout', has_children: false, properties: {
      Files: { type: 'files', id: 'files', files: [{ type: 'file', name: 'План.pdf',
        file: { url: 'https://storage.example.test/file.pdf?signature=temporary' } }] },
    } }]) }
  })
  const archive = await readBuildinSelection(mock, new Set([dbId]), () => {})
  const files = archive.databases[0].rows[0].cells.files
  assert.deepEqual(files.map(item => JSON.parse(item)), [{ name: 'План.pdf', source: 'https://buildin.ai/docs/' + rowId, referenceOnly: true }])
  assert.match(archive.warnings.join(' '), /не скачаны/)
})

test('pasting an unrelated or non-HTTPS address does not read a Buildin page', async () => {
  const calls = bridge(() => ({ data: { id: root, title: 'Root' } }))
  for (const address of [
    'http://example.test/docs/' + root, 'http://buildin.ai/docs/' + root,
    'https://other.example/docs/' + root, 'https://name@buildin.ai/docs/' + root,
  ]) await assert.rejects(buildinPageFromLink(address), /ссылку на страницу Buildin/)
  assert.equal(calls.length, 0)
  assert.equal((await buildinPageFromLink(root.replaceAll('-', ''))).id, root)
  assert.equal(calls.length, 1)
})

test('a page-scoped Buildin connection skips the workspace sidebar and walks selected pages', async () => {
  const parent = id(184), nested = id(185)
  const calls = bridge((action, args) => {
    if (action === 'connect') return { data: { id: source.id, credential: { resource_scope: 'pages' } } }
    if (action === 'buildin_list_workspace_directory') return { error: 'Workspace sidebar is unavailable', status: 401 }
    if (action === 'buildin_search') return { data: list([{ id: parent, title: 'Selected page' }]) }
    if (action === 'buildin_list_pages' && args.parent_id === parent) return { data: list([
      { id: nested, title: 'Nested page', has_children: false },
    ]) }
    if (action === 'buildin_get_page') return { data: { id: args.page_id, title: args.page_id === parent ? 'Selected page' : 'Nested page' } }
    if (action === 'buildin_get_block_children') return { data: list([]) }
    return { error: 'Unexpected tool', status: 501 }
  })
  const attached = await connectBuildin()
  assert.equal(attached.restricted, true)
  assert.deepEqual(attached.roots.map(page => page.id), [parent])
  const archive = await readBuildinSelection(attached, new Set([parent]), () => {})
  const parentPage = archive.pages.find(page => page.title === 'Selected page')
  assert.equal(archive.pages.find(page => page.title === 'Nested page').parentId, parentPage.id)
  assert.equal(calls.some(call => call.action === 'buildin_list_workspace_directory'), false)
})

test('a complete inline Buildin map remains inline and keeps its rich title without another request', async () => {
  const part = (plain_text, annotations) => ({ plain_text, annotations })
  const commands = bridge((action, args) => {
    if (action === 'buildin_get_page') return { data: { id: root, title: 'Root page' } }
    if (args.block_id === root) return { data: list([
      { id: id(181), type: 'mind_map', mind_map: {
        title: [part('Inline title', { bold: true })], nodes: [{ rich_text: [part('Branch', { italic: true })], children: [] }],
      } },
    ]) }
    throw new Error('an already available map must not be loaded again')
  })
  const archive = await readBuildinSelection(source, new Set([root]), () => {})
  assert.equal(archive.pages.length, 1)
  const map = archive.pages[0].blocks[0]
  assert.equal(map.type, 'listvaMindMap')
  assert.deepEqual(map.content, [{ type: 'text', text: 'Inline title', styles: { bold: true } }])
  assert.equal(map.children[0].content[0].styles.italic, true)
  assert.equal(commands.length, 2)
})

test('a Buildin synced copy with an empty child listing keeps the authorized source content', async () => {
  const copy = id(171), original = id(172)
  const calls = bridge((action, args) => {
    if (action === 'buildin_get_page') return { data: { id: root, title: 'Root' } }
    if (args.block_id === root) return { data: list([
      { id: copy, type: 'synced_block', has_children: true, synced_block: { synced_from: { block_id: original } } },
    ]) }
    if (args.block_id === original) return { data: list([fragment(173, 'Shared content')]) }
    return { data: list([]) }
  })
  const archive = await readBuildinSelection(source, new Set([root]), () => {})
  const imported = archive.pages[0].blocks[0]
  assert.equal(imported.type, 'listvaSynced')
  assert.equal(imported.props.syncId, original)
  assert.equal(imported.children[0].content[0].text, 'Shared content')
  assert.deepEqual(calls.map(call => call.args.block_id).filter(Boolean), [root, copy, original])
})

test('parallel Buildin database rows only read the same synced source once', async () => {
  const dbId = id(174), a = id(175), b = id(176), original = id(177)
  const calls = bridge((action, args) => {
    if (action === 'buildin_get_database') return { data: { id: dbId, title: 'DB', properties: {} } }
    if (action === 'buildin_query_database') return { data: list([
      { id: a, title: 'A', has_children: true }, { id: b, title: 'B', has_children: true },
    ]) }
    if (args.block_id === a || args.block_id === b) return { data: list([
      { id: args.block_id === a ? id(178) : id(179), type: 'synced_block', synced_block: { synced_from: { block_id: original } } },
    ]) }
    if (args.block_id === original) return { data: list([fragment(180, 'Shared content')]) }
    return { data: list([]) }
  }, (_action, args) => args.block_id === original ? 25 : 0)
  const archive = await readBuildinSelection({ ...source, roots: [{ id: dbId, name: 'DB', database: true }] }, new Set([dbId]), () => {})
  const copies = archive.pages.filter(page => ['A', 'B'].includes(page.title)).map(page => page.blocks[0])
  assert.equal(copies.length, 2)
  assert.ok(copies.every(block => block.type === 'listvaSynced' && block.children[0].content[0].text === 'Shared content'))
  assert.equal(calls.filter(item => item.args.block_id === original).length, 1)
})

test('a standalone Buildin database remains a child page with its own records', async () => {
  const dbId = id(167), rowId = id(168)
  const rootDef = { id: root, name: 'Root', database: false }
  const databaseDef = { id: dbId, name: 'Projects', database: true }
  let detailedPlacement = true
  bridge((action, args) => {
    if (action === 'buildin_get_database') return { data: { id: dbId, title: 'Projects', ...(detailedPlacement ? { is_inline: false } : {}), properties: {} } }
    if (action === 'buildin_query_database') return { data: list([{ id: rowId, title: 'Example', has_children: false }]) }
    if (action === 'buildin_get_page') return { data: { id: args.page_id, title: 'Root' } }
    if (action === 'buildin_get_block_children' && args.block_id === root) return { data: list([
      { id: id(169), type: 'child_database', child_database: { database_id: dbId, title: 'Projects', is_inline: false } },
    ]) }
    return { data: list([]) }
  })
  for (const roots of [[rootDef], [databaseDef, rootDef]]) {
    const archive = await readBuildinSelection({ ...source, roots }, new Set(roots.map(item => item.id)), () => {})
    const [parent, database, record] = ['Root', 'Projects', 'Example'].map(title => archive.pages.find(item => item.title === title))
    assert.equal(archive.pages.length, 3)
    assert.equal(archive.databases.length, 1)
    assert.equal(database.parentId, parent.id)
    assert.deepEqual(database.databaseIds, [archive.databases[0].id])
    assert.equal(record.parentId, database.id)
    assert.deepEqual(parent.blocks.map(block => [block.type, block.props.pageId]), [['listvaSubpage', database.id]])
    detailedPlacement = false
  }
})

test('standalone Buildin database and its nested folder use source parent metadata even without child blocks', async () => {
  const dbId = id(184), nested = id(185), row = id(186)
  const roots = [{ id: dbId, name: 'DB', database: true }, { id: nested, name: 'Подпапка', database: false },
    { id: root, name: 'Раздел', database: false }]
  bridge((action, args) => {
    if (action === 'buildin_get_database') return { data: { id: dbId, title: 'DB', is_inline: false,
      parent: { page_id: root }, properties: {} } }
    if (action === 'buildin_query_database') return { data: list([{ id: row, title: 'Запись', has_children: false }]) }
    if (action === 'buildin_get_page') return { data: args.page_id === nested
      ? { id: nested, title: 'Подпапка', page_type: 'folder', parent: { database_id: dbId } }
      : { id: root, title: 'Раздел' } }
    return { data: list([]) }
  })
  const archive = await readBuildinSelection({ ...source, roots }, new Set(roots.map(item => item.id)), () => {})
  const byTitle = new Map(archive.pages.map(item => [item.title, item]))
  assert.equal(archive.pages.length, 4)
  assert.equal(byTitle.get('DB').parentId, byTitle.get('Раздел').id)
  assert.equal(byTitle.get('Подпапка').parentId, byTitle.get('DB').id)
  assert.equal(byTitle.get('Запись').parentId, byTitle.get('DB').id)
})

test('Buildin Get Page parent metadata nests selected pages without importing unselected ancestors', async () => {
  const parent = id(162), nested = id(163), hidden = id(164)
  const roots = [nested, parent, root].map(id => ({ id, name: id, database: false }))
  const calls = bridge((action, args) => {
    if (action !== 'buildin_get_page') return { data: list([]) }
    const parentId = args.page_id === nested ? parent : args.page_id === root ? hidden : null
    return { data: { id: args.page_id, title: args.page_id, ...(parentId ? { parent: { type: 'page_id', page_id: parentId } } : {}) } }
  })
  const archive = await readBuildinSelection({ ...source, restricted: true, roots }, new Set(roots.map(item => item.id)), () => {})
  const byTitle = new Map(archive.pages.map(item => [item.title, item]))
  assert.equal(archive.pages.length, 3)
  assert.equal(byTitle.get(nested).parentId, byTitle.get(parent).id)
  assert.equal(byTitle.get(root).parentId, null)
  assert.equal(calls.some(({ args }) => Object.values(args).includes(hidden)), false)
})

test('a cycle in Buildin catalog hints does not hide every page from selection', async () => {
  const first = id(165), second = id(166)
  const folder = (id, title, parent) => ({ id, title, page_type: 'folder', parent: { page_id: parent } })
  const a = folder(first, 'Folder A', second), b = folder(second, 'Folder B', first)
  bridge((action, args) => {
    if (action === 'connect') return { data: { id: source.id } }
    if (action === 'buildin_list_workspace_directory') return { data: { team: list([a, b]), shared: list([]), private: list([]) } }
    if (action === 'buildin_get_page') return { data: args.page_id === first ? a : b }
    return { data: list([]) }
  })
  const chosen = await connectBuildin()
  assert.equal(chosen.roots.length, 1)
  const archive = await readBuildinSelection(chosen, new Set(chosen.roots.map(node => node.id)), () => {})
  assert.equal(archive.pages.length, 2)
  assert.equal(archive.pages.filter(page => !page.parentId).length, 1)
  assert.match(archive.warnings.join(' '), /циклическ/)
})

test('reimport resumes an untouched partial page containing a normalized emoji block', async () => {
  let denied = true
  bridge((action, args) => {
    if (action === 'buildin_get_page') return { data: { id: root, title: 'Root' } }
    if (!args.start_cursor) return { data: { results: [fragment(10, '\u{1f600}')], has_more: true, next_cursor: 'cursor-A' } }
    return denied ? { error: 'Forbidden', status: 403 } : { data: list([fragment(11, 'second')]) }
  })
  const partial = await readBuildinSelection(source, new Set([root]), () => {})
  const imported = mergeBuildinWorkspace({ schema: 1, pages: [], databases: [] }, partial)
  assert.equal(imported.pages[0].blocks[0].type, 'listvaEmoji')
  denied = false
  const full = await readBuildinSelection(source, new Set([root]), () => {})
  const updated = mergeBuildinWorkspace(imported, full)
  assert.deepEqual(updated.pages[0].blocks.map(block => block.type), ['listvaEmoji', 'paragraph'])
  assert.strictEqual(updated.pages[0].blocks[0], imported.pages[0].blocks[0])
  assert.equal(updated.pages[0].buildinPartialPrefix, undefined)
  const edited = { ...imported, pages: [{ ...imported.pages[0], blocks: [
    { ...imported.pages[0].blocks[0], props: { emoji: '\u{1f601}' } },
  ] }] }
  assert.strictEqual(mergeBuildinWorkspace(edited, full), edited)
})

test('a selected-page import follows an explicit folder link without needing the workspace catalog', async () => {
  const folder = id(71)
  bridge((action, args) => {
    if (action === 'buildin_list_pages') return { error: 'Forbidden', status: 403 }
    if (action === 'buildin_get_page' && args.page_id === id(75)) return { error: 'Forbidden', status: 403 }
    if (action === 'buildin_get_page') return { data: args.page_id === folder
      ? { id: folder, title: 'Folder', page_type: 'folder', parent: { page_id: root } }
      : { id: root, title: 'Root' } }
    assert.equal(action, 'buildin_get_block_children')
    return { data: list(args.block_id === root ? [
      { id: id(72), type: 'folder', folder: { page_id: folder, title: 'Folder' } },
      { id: id(73), type: 'folder', has_children: false, folder: { title: 'Inline grouping only' } },
      { id: id(76), type: 'folder', folder: { page_id: id(75), title: 'Limited', children: [fragment(77, 'Visible content')] } },
    ] : [fragment(74, 'Nested content')]) }
  })
  const archive = await readBuildinSelection({ ...source, restricted: true }, new Set([root]), () => {})
  const parent = archive.pages.find(page => page.title === 'Root')
  assert.equal(archive.pages.find(page => page.title === 'Folder')?.parentId, parent.id)
  assert.deepEqual(parent.blocks.map(block => block.type), ['listvaSubpage', 'toggleListItem', 'toggleListItem'])
  assert.equal(parent.blocks[2].children[0].content[0].text, 'Visible content')
})

test('the first Buildin view preserves manual record order without applying its filter to the import', async () => {
  const dbId = id(201), viewId = id(202), a = id(203), b = id(204), outside = id(205)
  const mock = { ...source, roots: [{ id: dbId, name: 'Records', database: true }] }
  let orderError
  bridge((action, args) => {
    if (action === 'buildin_get_database') return { data: { title: 'Records', properties: {} } }
    if (action === 'buildin_list_database_views') return { data: list([{ id: viewId, title: 'Primary', type: 'table' }]) }
    if (action === 'buildin_get_database_view') {
      assert.deepEqual(args, { database_id: dbId, view_id: viewId })
      return orderError ? { error: 'Unavailable', status: orderError } : { data: { id: viewId, page_sort: [b.replaceAll('-', ''), a, b] } }
    }
    assert.equal(action, 'buildin_query_database')
    assert.equal(args.view_id, undefined, 'the query must include records hidden by the view')
    return { data: list([a, b, outside].map(id => ({ id, title: id, has_children: false, properties: {} }))) }
  })
  const archive = await readBuildinSelection(mock, new Set([dbId]), () => {})
  assert.deepEqual(archive.databases[0].rows.map(row => row.id), [b, a, outside])
  orderError = 501
  const fallback = await readBuildinSelection(mock, new Set([dbId]), () => {})
  assert.deepEqual(fallback.databases[0].rows.map(row => row.id), [a, b, outside])
  assert.match(fallback.warnings.join(' '), /ручной порядок/)
  orderError = 503
  const duringTemporaryFailure = await readBuildinSelection(mock, new Set([dbId]), () => {})
  assert.deepEqual(duringTemporaryFailure.databases[0].rows.map(row => row.id), [a, b, outside])
  orderError = 401
  await assert.rejects(readBuildinSelection(mock, new Set([dbId]), () => {}), { status: 401 })
})

test('readable Buildin descendants are not skipped when a catalog folder is inaccessible', async () => {
  const hidden = id(210), leaf = id(211), trashed = id(213), trashedLeaf = id(214)
  const mock = { ...source, catalog: [
    { ...page, folder: true }, { id: hidden, name: 'Restricted folder', folder: true, parentId: root },
    { id: leaf, name: 'Readable page', parentId: hidden },
    { id: trashed, name: 'Archived folder', folder: true, parentId: root },
    { id: trashedLeaf, name: 'Below archived folder', parentId: trashed },
  ] }
  const calls = bridge((action, args) => {
    if (action === 'buildin_list_pages') return { data: list([]) }
    if (action === 'buildin_get_page' && args.page_id === trashed) return { data: { id: trashed, archived: true } }
    if (action === 'buildin_get_page') return args.page_id === hidden ? { error: 'Forbidden', status: 403 }
      : { data: { id: args.page_id, title: args.page_id === root ? 'Root' : 'Readable page' } }
    assert.equal(action, 'buildin_get_block_children')
    return { data: list(args.block_id === leaf ? [fragment(212, 'Kept')] : []) }
  })
  const archive = await readBuildinSelection(mock, new Set([root]), () => {})
  const parent = archive.pages.find(page => page.title === 'Root')
  assert.equal(archive.pages.find(page => page.title === 'Readable page')?.parentId, parent.id)
  assert.equal(archive.pages.some(page => page.title === 'Restricted folder'), false)
  assert.equal(calls.some(call => call.args.page_id === trashedLeaf), false)
  assert.match(archive.warnings.join(' '), /нет доступа/)
})

test('workspace authorization keeps its folder catalog when the combined listing is unavailable', async () => {
  const calls = bridge((action) => {
    if (action === 'connect') return { data: { id: source.id, credential: { resource_scope: 'workspace' } } }
    if (action === 'buildin_list_workspace_directory') return { error: 'Helper unavailable', status: 501 }
    if (action === 'buildin_list_team_pages') return { data: list([
      { id: root, object: 'folder', title: 'Folder' },
      { id: child, object: 'page', title: 'Child', parent: { page_id: root } },
    ]) }
    if (action === 'buildin_list_share_pages' || action === 'buildin_list_private_pages') return { error: 'Forbidden', status: 403 }
    if (action === 'buildin_search') return { error: 'Search unavailable', status: 501 }
    assert.fail(action)
  })
  const connected = await connectBuildin()
  assert.equal(connected.restricted, false)
  assert.deepEqual(connected.roots.map(item => item.id), [root])
  assert.equal(connected.catalog.find(item => item.id === child).parentId, root)
  assert.equal(calls.some(call => call.action === 'buildin_search'), false)
})

test('an omitted workspace catalog section is fetched through its own listing', async () => {
  const calls = bridge((action) => {
    if (action === 'connect') return { data: { id: source.id } }
    if (action === 'buildin_list_workspace_directory') return { data: { team: list([]), private: list([]) } }
    if (action === 'buildin_list_share_pages') return { data: list([{ id: root, object: 'page', title: 'Shared' }]) }
    assert.fail(action)
  })
  assert.deepEqual((await connectBuildin()).roots.map(node => node.id), [root])
  assert.deepEqual(calls.map(call => call.action), ['connect','buildin_list_workspace_directory','buildin_list_share_pages'])
})

test('a Buildin link with a readable title slug resolves to the same imported page', async () => {
  const mock = { ...source, roots: [page, { id: child, name: 'Lesson', database: false }] }
  bridge((action, args) => {
    if (action === 'buildin_get_page') return { data: { id: args.page_id, title: args.page_id === child ? 'Lesson' : 'Root' } }
    assert.equal(action, 'buildin_get_block_children')
    return { data: list(args.block_id === child ? [] : [{
      id: id(240), type: 'paragraph', paragraph: { rich_text: [{ plain_text: 'Lesson', annotations: { bold: true },
        href: 'https://buildin.ai/docs/some-lesson-' + child + '?source=workspace' }] },
    }]) }
  })
  const archive = await readBuildinSelection(mock, new Set([root, child]), () => {})
  const inline = archive.pages.find(page => page.title === 'Root').blocks[0].content[0]
  assert.equal(inline.type, 'listvaPageLink')
  assert.equal(inline.props.pageId, archive.pages.find(page => page.title === 'Lesson').id)
  assert.equal(inline.content[0].styles.bold, true)
})

test('merging Buildin pages keeps styling on standalone links while plain links become link rows', () => {
  const hostId = 'buildin-' + 'a'.repeat(64)
  const targetId = 'buildin-' + 'b'.repeat(64)
  const link = (text, styles = {}) => ({ type: 'listvaPageLink', props: { pageId: targetId }, content: [{ type: 'text', text, styles }] })
  const archive = {
    format: 'listva-buildin-1', databases: [], attachments: [],
    pages: [
      { id: hostId, title: 'Folder', parentId: null, databaseIds: [], blocks: [
        { type: 'paragraph', content: [link('Plain link')] },
        { type: 'paragraph', content: [link('Styled link', { bold: true, backgroundColor: 'yellow' })] },
        { type: 'paragraph', props: { textAlignment: 'center' }, content: [link('Centered link')] },
      ] },
      { id: targetId, title: 'Target', parentId: null, databaseIds: [], blocks: [] },
    ],
  }
  const merged = mergeBuildinWorkspace({ schema: 1, pages: [], databases: [] }, archive)
  const [plain, styled, centered] = merged.pages.find(page => page.id === hostId).blocks
  assert.equal(plain.type, 'listvaSubpage')
  assert.equal(plain.props.pageId, targetId)
  assert.equal(styled.type, 'paragraph')
  assert.deepEqual(styled.content, [link('Styled link', { bold: true, backgroundColor: 'yellow' })])
  assert.equal(centered.type, 'paragraph')
  assert.equal(centered.props.textAlignment, 'center')
  assert.deepEqual(centered.content, [link('Centered link')])
})

test('a partial import from an old version can resume after the link formatting fix', () => {
  const hostId = 'buildin-' + 'a'.repeat(64)
  const targetId = 'buildin-' + 'b'.repeat(64)
  const target = { id: targetId, title: 'Target', parentId: null, databaseIds: [], blocks: [] }
  const link = { type: 'paragraph', id: 'existing', content: [
    { type: 'listvaPageLink', props: { pageId: targetId }, content: [{ type: 'text', text: 'Old name', styles: { bold: true } }] },
  ] }
  const prefix = { type: 'listvaSubpage', id: 'existing', props: { pageId: targetId, appearance: 'row', label: 'Old name' } }
  const host = { id: hostId, title: 'Folder', parentId: null, databaseIds: [] }
  const saved = { ...host, buildinPartialPrefix: 1, blocks: [prefix] }
  const suffix = { type: 'paragraph', id: 'suffix', content: 'Now available' }
  const archive = { format: 'listva-buildin-1', databases: [], attachments: [],
    pages: [{ ...host, blocks: [link, suffix] }, target] }
  const original = { schema: 1, pages: [saved, target], databases: [] }
  const complete = mergeBuildinWorkspace(original, archive)
  assert.deepEqual(complete.pages[0].blocks, [prefix, suffix])
  assert.equal(complete.pages[0].buildinPartialPrefix, undefined)
  const edited = { ...saved, blocks: [{ ...prefix, props: { ...prefix.props, label: 'My custom label' } }] }
  assert.strictEqual(mergeBuildinWorkspace({ ...original, pages: [edited, target] }, archive).pages[0], edited)
})

test('imported blocks get repeatable, unique IDs even inside two copies of a sync block', () => {
  const pageId = 'buildin-' + 'e'.repeat(64)
  const copy = () => ({ type: 'listvaSynced', props: { syncId: 'group' }, children: [{ type: 'paragraph', content: 'Shared text' }] })
  const archive = {
    format: 'listva-buildin-1', databases: [], attachments: [],
    pages: [{ id: pageId, title: 'Imported', parentId: null, databaseIds: [], blocks: [
      { type: 'paragraph', id: 'existing-id', content: 'Already identified' }, copy(), copy(),
    ] }],
  }
  const base = { schema: 1, pages: [], databases: [] }
  const merged = mergeBuildinWorkspace(base, archive)
  const blocks = merged.pages[0].blocks
  const ids = items => items.flatMap(block => [block.id, ...ids(block.children ?? [])])
  assert.equal(ids(blocks).every(Boolean), true)
  assert.equal(new Set(ids(blocks)).size, 5)
  assert.equal(blocks[0].id, 'existing-id')
  assert.deepEqual(ids(mergeBuildinWorkspace(base, archive).pages[0].blocks), ids(blocks))
  assert.strictEqual(mergeBuildinWorkspace(merged, archive), merged)
})

test('rejects malformed imported view settings and choices before saving pages', async () => {
  const pageId = 'buildin-' + 'd'.repeat(64), dbId = 'buildin-' + 'e'.repeat(64)
  const view = { id: 'list', name: 'Задачи', layout: 'table', fieldOrder: ['state'] }
  const database = { id: dbId, name: 'База', fields: [{ id: 'state', name: 'Статус', kind: 'select', options: ['Готово'] }], rows: [], views: [view] }
  const note = { id: pageId, title: 'План', parentId: null, databaseIds: [dbId], blocks: [], linkedViews: { [dbId]: [view] } }
  const data = { format: 'listva-buildin-1', databases: [database], pages: [note], attachments: [] }
  const inspect = input => readBuildinArchive(archiveFile(JSON.stringify(input)))
  assert.deepEqual((await inspect(data)).archive.pages[0].linkedViews, note.linkedViews)
  await assert.rejects(inspect({ ...data, databases: [{ ...database, views: [{ ...view, fieldOrder: {} }] }] }), /повреждено представление/)
  await assert.rejects(inspect({ ...data, databases: [{ ...database, fields: [{ ...database.fields[0], options: {} }] }] }), /повреждены поля/)
  await assert.rejects(inspect({ ...data, pages: [{ ...note, linkedViews: { [dbId]: [{ ...view, filterGroups: [{ id: 'g', rules: [null] }] }] } }] }), /повреждено представление/)
})

test('a malformed Buildin block list cannot create a falsely complete empty page', async () => {
  let serviceHealthy = false
  const calls = bridge((action) => {
    if (action === 'buildin_get_page') return { data: { id: root, title: 'Root' } }
    assert.equal(action, 'buildin_get_block_children')
    return { data: serviceHealthy ? list([fragment(10, 'Source text')]) : { has_more: false, results: null } }
  })
  await assert.rejects(readBuildinSelection(source, new Set([root]), () => {}), /Buildin вернул неполный список/)
  serviceHealthy = true
  const archive = await readBuildinSelection(source, new Set([root]), () => {})
  assert.equal(archive.pages[0].blocks[0].content[0].text, 'Source text')
  assert.deepEqual(calls.map(call => call.action), ['buildin_get_page', 'buildin_get_block_children', 'buildin_get_block_children'])
})

test('links to archived or deleted Buildin pages and databases are not offered for import', async () => {
  bridge(action => action === 'buildin_get_page' ? { data: { id: root, archived: true } } : {})
  await assert.rejects(buildinPageFromLink(root), /в архиве или корзине/)
  bridge(action => action === 'buildin_get_page' ? { error: 'Not found', status: 404 }
    : { data: { id: root, in_trash: true } })
  await assert.rejects(buildinPageFromLink(root), /в архиве или корзине/)
})

test('prepared Buildin ZIP rejects malformed text runs or table cells before opening or merging', async () => {
  const pageId = 'buildin-' + 'e'.repeat(64)
  const wrapped = blocks => ({
    format: 'listva-buildin-1', databases: [], attachments: [],
    pages: [{ id: pageId, title: 'Nested table', parentId: null, databaseIds: [], blocks }],
  })
  const inspect = blocks => readBuildinArchive(archiveFile(JSON.stringify(wrapped(blocks))))
  const table = cells => ({ type: 'table', content: { type: 'tableContent', rows: [{ cells }] } })
  const textRun = { type: 'text', text: 'Ready', styles: { bold: true } }
  await inspect([table(['legacy plain', [textRun], { type: 'tableCell', content: [textRun] }])])
  for (const bad of [table(null), table([null]), table([{ type: 'tableCell', content: [null] }]),
    { type: 'paragraph', content: [null] }, { type: 'paragraph', content: [{ type: 'link', content: [textRun] }] }]) {
    await assert.rejects(inspect([{ type: 'paragraph', children: [bad] }]), /повреждён блок страницы/)
  }
})

test('Buildin person columns read all pages or retain the visible names with a warning', async () => {
  const dbId = id(300), row = id(301), first = id(302), second = id(303), third = id(304)
  const selected = { ...source, roots: [{ id: dbId, name: 'Team', database: true }] }
  let denied = false
  bridge((action, args) => {
    if (action === 'buildin_get_database') return { data: { title: 'Team', properties: {
      People: { name: 'People', type: 'people', id: 'people' },
    } } }
    if (action === 'buildin_list_database_views') return { data: list([]) }
    if (action === 'buildin_query_database') return { data: list([{ id: row, title: 'Record', has_children: false, properties: {
      People: { id: 'people', type: 'people', has_more: true, people: [{ id: first, name: 'Ada' }] },
    } }]) }
    assert.equal(action, 'buildin_get_page_property')
    assert.equal(args.property_id, 'people')
    if (!args.start_cursor) return { data: { results: [{ id: first, name: 'Ada' }, { id: second, name: 'Max' }], has_more: true, next_cursor: 'more-people' } }
    assert.equal(args.start_cursor, 'more-people')
    return denied ? { error: 'Forbidden', status: 403 } : { data: list([{ id: third, name: 'Vi' }]) }
  })
  const archive = await readBuildinSelection(selected, new Set([dbId]), () => {})
  assert.equal(archive.databases[0].rows[0].cells.people, 'Ada, Max, Vi')
  denied = true
  const restricted = await readBuildinSelection(selected, new Set([dbId]), () => {})
  assert.equal(restricted.databases[0].rows[0].cells.people, 'Ada, Max')
  assert.match(restricted.warnings.join(' '), /неполный список людей/)
})

test('a later Buildin import cannot make a database row disappear into a cycle', () => {
  const pageA = { id: 'a', title: 'A', parentId: 'b', databaseIds: [], blocks: [] }
  const pageB = { ...pageA, id: 'b', parentId: 'a', title: 'B' }
  const rowA = { id: 'row-a', pageId: 'a', parentRowId: 'row-b', cells: {} }
  const rowB = { id: 'row-b', pageId: 'b', parentRowId: 'row-a', cells: {} }
  const db = { id: 'database', name: 'Records', fields: [], rows: [rowA] }
  const workspace = { schema: 1, pages: [pageA], databases: [db] }
  const input = {
    format: 'listva-buildin-1', pages: [{ ...pageA, parentId: null }, pageB], attachments: [],
    databases: [{ ...db, rows: [{ ...rowA, parentRowId: undefined }, rowB] }],
  }
  const result = mergeBuildinWorkspace(workspace, input)
  assert.deepEqual(result.databases[0].rows, [rowA, { ...rowB, parentRowId: undefined }])
  assert.deepEqual(result.pages.map(page => [page.id, page.parentId]), [['a', 'b'], ['b', null]])
  assert.strictEqual(mergeBuildinWorkspace(result, input), result)
})

test('an imported legacy callout gives its quoted text a stable editable block ID', () => {
  const pageId = 'buildin-' + 'e'.repeat(64)
  const archive = {
    format: 'listva-buildin-1', databases: [], attachments: [],
    pages: [{ id: pageId, title: 'Callout', icon: 'file', parentId: null, databaseIds: [],
      blocks: [{ type: 'quote', content: [
        { type: 'text', text: '💡 ', styles: {} },
        { type: 'text', text: 'Note', styles: { bold: true } },
      ] }],
    }],
  }
  const empty = { schema: 1, pages: [], databases: [] }
  const block = mergeBuildinWorkspace(empty, archive).pages[0].blocks[0]
  assert.equal(block.type, 'listvaCallout')
  assert.equal(block.children[0].content[0].text, 'Note')
  assert.ok(block.children[0].id)
  assert.equal(mergeBuildinWorkspace(empty, archive).pages[0].blocks[0].children[0].id, block.children[0].id)
})

test('deep Buildin mind map branches retain their source link when the editor depth limit is reached', async () => {
  const tree = { text: 'Root', children: [] }
  let node = tree
  for (let depth = 1; depth <= 103; depth++) {
    const next = { text: 'Level ' + depth, children: [] }
    node.children = [next]
    node = next
  }
  bridge(action => {
    if (action === 'buildin_get_page') return { data: { id: root, title: 'Source' } }
    assert.equal(action, 'buildin_get_block_children')
    return { data: list([{ id: id(47), type: 'mind_map', mind_map: { root: tree } }]) }
  })
  const archive = await readBuildinSelection(source, new Set([root]), () => {})
  let current = archive.pages[0].blocks[0], layers = 0
  while (current.children?.length) { layers++; current = current.children[0] }
  assert.equal(layers, 100)
  assert.equal(current.content[0].href, 'https://buildin.ai/docs/' + root)
  assert.match(archive.warnings.join(' '), /слишком глубокой интеллект-карты/)
})

test('Buildin retains link and media address from the alternate field when the primary field is empty', async () => {
  bridge(action => {
    if (action === 'buildin_get_page') return { data: { id: root, title: 'Source' } }
    assert.equal(action, 'buildin_get_block_children')
    return { data: list([
      { id: id(90), type: 'paragraph', paragraph: { rich_text: [{ plain_text: 'Handout', href: '',
        annotations: { bold: true }, text: { content: 'Handout', link: { url: 'https://example.test/handout' } },
      }] } },
      { id: id(91), type: 'image', image: { type: 'external', external: { url: '' }, url: 'https://example.test/media.png', name: 'Preview' } },
      { id: id(92), type: 'image', image: { type: 'file', external: { url: '' }, url: 'https://example.test/temporary-file', name: 'Private' } },
    ]) }
  })
  const archive = await readBuildinSelection(source, new Set([root]), () => {})
  const [paragraph, external, privateFile] = archive.pages[0].blocks
  assert.equal(paragraph.content[0].href, 'https://example.test/handout')
  assert.equal(paragraph.content[0].content[0].styles.bold, true)
  assert.equal(external.props.url, 'https://example.test/media.png')
  assert.equal(privateFile.type, 'paragraph')
  assert.equal(privateFile.content[0].href, 'https://buildin.ai/docs/' + root)
})

test('Buildin choice cells resolve IDs using the current database choice names', async () => {
  const dbId = id(401), rowId = id(402), current = id(403), other = id(404)
  const schema = {
    Stage: { id: 'stage', name: 'Stage', type: 'select', select: { options: [{ id: current, name: 'Ready', color: 'green' }] } },
    Tags: { id: 'tags', name: 'Tags', type: 'multi_select', multi_select: { options: [
      { id: current, name: 'Urgent', color: 'red' }, { id: other, name: 'School', color: 'blue' },
    ] } },
  }
  bridge(action => {
    if (action === 'buildin_get_database') return { data: { id: dbId, title: 'Board', properties: schema } }
    if (action === 'buildin_list_database_views') return { data: list([]) }
    assert.equal(action, 'buildin_query_database')
    return { data: list([{ id: rowId, has_children: false, properties: {
      Stage: { type: 'select', id: 'stage', select: { id: current.replaceAll('-', ''), name: 'Old name' } },
      Tags: { type: 'multi_select', id: 'tags', multi_select: [{ id: current }, { id: other }, { id: other }] },
    } }]) }
  })
  const archive = await readBuildinSelection({ ...source, roots: [{ id: dbId, name: 'Board', database: true }] }, new Set([dbId]), () => {})
  assert.deepEqual({ ...archive.databases[0].rows[0].cells }, { stage: 'Ready', tags: ['Urgent','School'] })
})

test('a newly imported synced copy adopts the locally edited shared text without overwriting existing pages', () => {
  const block = value => ({ type: 'listvaSynced', props: { syncId: 'original-shared-group' },
    children: [{ type: 'paragraph', content: value }] })
  const note = (letter, title, value) => ({ id: 'buildin-' + letter.repeat(64), title, icon: 'file', parentId: null,
    databaseIds: [], blocks: [block(value)],
  })
  const first = note('a', 'First', 'Source text')
  const second = note('b', 'Second', 'Source text')
  const base = { format: 'listva-buildin-1', databases: [], attachments: [] }
  const workspace = mergeBuildinWorkspace({ schema: 1, pages: [], databases: [] }, { ...base, pages: [first] })
  const old = workspace.pages[0]
  workspace.pages[0] = { ...old, blocks: [{ ...old.blocks[0], children: [{ ...old.blocks[0].children[0], content: 'Local edit' }] }] }
  const merged = mergeBuildinWorkspace(workspace, { ...base, pages: [first, second] })
  assert.strictEqual(merged.pages[0], workspace.pages[0])
  assert.equal(merged.pages[1].blocks[0].children[0].content, 'Local edit')
  assert.notEqual(merged.pages[1].blocks[0].children[0].id, merged.pages[0].blocks[0].children[0].id)
  assert.strictEqual(mergeBuildinWorkspace(merged, { ...base, pages: [first, second] }), merged)
})

test('non-HTTPS Buildin media and bookmarks retain their external link without embedding it', async () => {
  bridge(action => {
    if (action === 'buildin_get_page') return { data: { id: root, title: 'Source' } }
    assert.equal(action, 'buildin_get_block_children')
    return { data: list([
      { id: id(90), type: 'image', image: { type: 'external', external: { url: 'http://example.test/legacy.png' }, name: 'Image' } },
      { id: id(91), type: 'bookmark', bookmark: { url: 'http://example.test/legacy', title: 'Bookmark' } },
      { id: id(92), type: 'image', image: { type: 'file', url: 'http://example.test/temporary-file', name: 'Private' } },
    ]) }
  })
  const archive = await readBuildinSelection(source, new Set([root]), () => {})
  const [image, bookmark, privateFile] = archive.pages[0].blocks
  assert.deepEqual([image.type, bookmark.type, privateFile.type], ['paragraph','paragraph','paragraph'])
  assert.deepEqual([image.content[0].href, bookmark.content[0].href, privateFile.content[0].href],
    ['http://example.test/legacy.png','http://example.test/legacy','https://buildin.ai/docs/' + root])
})

test('cyclic source metadata yields to the real Buildin child-page placement', async () => {
  const section = id(731), folder = id(732);
  const scope = { ...source, roots: [{ id: folder, name: 'Папка', database: false }, { id: section, name: 'Раздел', database: false }] };
  bridge((action, args) => {
    if (action === 'buildin_get_page') return { data: args.page_id === section
      ? { id: section, title: 'Раздел', parent: { type: 'page_id', page_id: folder } }
      : { id: folder, title: 'Папка' } };
    if (action === 'buildin_get_block_children') return { data: list(args.block_id === section
      ? [{ id: id(733), type: 'child_page', child_page: { page_id: folder } }] : []) };
    assert.fail('Unexpected Buildin action: ' + action);
  });
  const result = await readBuildinSelection(scope, new Set([section, folder]), () => {});
  const parent = result.pages.find(page => page.title === 'Раздел');
  const nested = result.pages.find(page => page.title === 'Папка');
  assert.equal(parent.parentId, null);
  assert.equal(nested.parentId, parent.id);
  assert.ok(result.warnings.some(warning => warning.includes('циклическая вложенность')));
});

test('direct Buildin import keeps an empty table and preserves a link to an inaccessible table', async () => {
  const emptyTable = id(736), closedTable = id(737)
  bridge((action, args) => {
    if (action === 'buildin_get_page') return { data: { id: root, title: 'Таблицы' } }
    assert.equal(action, 'buildin_get_block_children')
    if (args.block_id === root) return { data: list([emptyTable, closedTable].map(id => ({
      id, type: 'table', table: { table_width: 2, has_column_header: true },
    }))) }
    if (args.block_id === closedTable) return { ok: false, status: 403, error: 'closed' }
    return { data: list([]) }
  })
  const archive = await readBuildinSelection(source, new Set([root]), () => {})
  const [empty, closed] = archive.pages[0].blocks
  assert.equal(empty.type, 'table')
  assert.equal(empty.content.rows[0].cells.length, 2)
  assert.equal(empty.content.headerRows, 1)
  assert.equal(closed.content[0].href, 'https://buildin.ai/docs/' + root)
  assert.ok(archive.warnings.some(warning => warning.includes('Строки обычной таблицы')))
});

test('repeat import adds a reciprocal field ID to a matching relation without resetting local cells', () => {
  const record = { id: 'a', title: 'Source', parentId: null, databaseIds: [], blocks: [] }
  const field = { id: 'forward', name: 'Edited locally', kind: 'relation', targetDatabaseId: 'target' }
  const row = { id: 'record', pageId: record.id, cells: { forward: ['local'] } }
  const previous = { id: 'source', name: 'Source', fields: [field], rows: [row] }
  const base = { schema: 1, pages: [record], databases: [previous] }
  const incoming = { ...previous, fields: [{ ...field, name: 'Buildin name', pairedRelationId: 'inverse' }],
    rows: [{ ...row, cells: { forward: ['in-buildin'] } }] }
  const merged = mergeBuildinWorkspace(base, { pages: [record], databases: [incoming], attachments: [], format: 'listva-buildin-1' })
  assert.equal(merged.databases[0].fields[0].pairedRelationId, 'inverse')
  assert.equal(merged.databases[0].fields[0].name, 'Edited locally')
  assert.deepEqual(merged.databases[0].rows[0].cells.forward, ['local'])
});

test('a separately selected record still opens under its real standalone Buildin database', async () => {
  const dbId = id(741), recordId = id(742), foreignId = id(743), foreignDb = id(744)
  const record = { id: recordId, title: 'Отдельно выбранная запись', has_children: false, parent: { database_id: dbId } }
  const foreign = { id: foreignId, title: 'Чужая запись', has_children: false, parent: { database_id: foreignDb } }
  const roots = [{ id: recordId, name: record.title, database: false }, { id: dbId, name: 'Моя база', database: true }]
  bridge((action) => {
    if (action === 'buildin_get_page') return { data: record }
    if (action === 'buildin_get_database') return { data: { id: dbId, title: 'Моя база', is_inline: false, properties: {} } }
    if (action === 'buildin_query_database') return { data: list([record, record, foreign]) }
    return { data: list([]) }
  })
  const archive = await readBuildinSelection({ ...source, roots }, new Set([recordId, dbId]), () => {})
  const host = archive.pages.find(page => page.title === 'Моя база')
  const imported = archive.pages.find(page => page.title === record.title)
  assert.equal(archive.pages.length, 2)
  assert.equal(imported.parentId, host.id)
  assert.deepEqual(archive.databases[0].rows.map(row => row.pageId), [imported.id])
  assert.ok(archive.warnings.some(warning => warning.includes('другую базу')))
});

test('a Buildin grant with readable page metadata but no block reader imports an incomplete page safely', async () => {
  let blocks = false
  bridge((action) => {
    if (action === 'buildin_get_page') return { data: { id: root, title: 'Выбранная заметка' } }
    assert.equal(action, 'buildin_get_block_children')
    return blocks ? { data: list([{ id: id(745), type: 'paragraph', paragraph: { rich_text: 'Дочитанный текст' } }]) }
      : { error: 'method unavailable for this grant', status: 501 }
  })
  const limited = await readBuildinSelection(source, new Set([root]), () => {})
  assert.equal(limited.pages[0].buildinPartialPrefix, 0)
  assert.ok(limited.warnings.some(warning => warning.includes('не предоставил этот способ чтения')))
  const current = mergeBuildinWorkspace({ schema: 1, pages: [], databases: [] }, limited)
  blocks = true
  const full = await readBuildinSelection(source, new Set([root]), () => {})
  const restored = mergeBuildinWorkspace(current, full)
  assert.equal(restored.pages.length, 1)
  assert.equal(restored.pages[0].blocks[0].content[0].text, 'Дочитанный текст')
  assert.equal(restored.pages[0].buildinPartialPrefix, undefined)
});

test('direct Buildin private file uses scoped block request and upgrades only an untouched source link', async () => {
  const blockId = id(747)
  let allow = false, downloaded = 0, uploaded = 0
  bridge((action, args) => {
    if (action === 'buildin_get_page') return { data: { id: root, title: 'Private attachment' } }
    if (action === 'buildin_get_block_children') return { data: list([{
      id: blockId, type: 'file', file: { type:'file', caption:[{ plain_text:'План' }],
        file:{ oss_name:'s3/folder/%D0%9F%D0%BB%D0%B0%D0%BD.pdf', url:'https://cdn2.buildin.ai/s3/folder/plan.pdf?token=fixture-only', size:12 } },
    }]) }
    assert.equal(action, 'inlife_read_buildin_attachment')
    assert.deepEqual(args, { block_id: blockId, oss_name: 's3/folder/%D0%9F%D0%BB%D0%B0%D0%BD.pdf' })
    downloaded++
    return allow ? { data:{ base64: Buffer.from('%PDF fixture').toString('base64'), mime:'application/pdf' } }
      : { error:'different grant', status:403 }
  })
  const archive = await readBuildinSelection(source, new Set([root]), () => {})
  assert.equal(directBuildinFileCount(archive), 1)
  assert.ok(!JSON.stringify(archive).includes('fixture-only'))
  const save = async file => {
    uploaded++
    assert.equal(file.name,'План.pdf')
    assert.equal(file.type,'application/pdf')
    assert.equal(await file.text(),'%PDF fixture')
    return 'listva-file:fixture'
  }
  assert.equal((await saveDirectBuildinFiles(archive,'local',save,() => {})).missed,1)
  const before = mergeBuildinWorkspace({ schema:1,pages:[],databases:[] },archive)
  const edited = structuredClone(before)
  edited.pages[0].blocks[0].content = 'оставить мой текст'
  allow = true
  const ready = await saveDirectBuildinFiles(archive,'local',save,() => {})
  assert.equal(ready.missed,0)
  assert.deepEqual(ready.archive.pages[0].blocks[0].props,{ url:'listva-file:fixture',name:'План.pdf',caption:'План' })
  assert.equal(mergeBuildinWorkspace(before,ready.archive).pages[0].blocks[0].type,'file')
  assert.equal(mergeBuildinWorkspace(edited,ready.archive).pages[0].blocks[0].content,'оставить мой текст')
  await saveDirectBuildinFiles(archive,'local',save,() => {})
  assert.equal(downloaded,2)
  assert.equal(uploaded,1)
});

test('direct Buildin database file uses authorized record property and preserves local replacements on reimport', async () => {
  const dbId = id(751), recordId = id(752);
  const external = { type:'external', name:'Открытая ссылка', external:{ url:'https://example.test/open.pdf' }};
  const attached = { type:'file', name:'Отчёт.pdf', file:{ oss_name:'s3/synthetic/report.pdf',
    url:'https://cdn2.buildin.ai/s3/synthetic/report.pdf?token=ephemeral-case' }};
  const roots = [{ id:dbId, name:'Документы', database:true }];
  let downloads = 0;
  bridge((action, args) => {
    if (action === 'buildin_get_database') return { data:{ id:dbId, title:'Документы', is_inline:false,
      properties:{ files:{ id:'files', name:'Файлы', type:'files' }}}};
    if (action === 'buildin_list_database_views') return { data:list([]) };
    if (action === 'buildin_query_database') return { data:list([{
      id:recordId, parent:{ database_id:dbId }, title:'Строка', has_children:false,
      properties:{ files:{ id:'files', type:'files', files:[external, attached] }},
    }]) };
    assert.equal(action, 'inlife_read_buildin_attachment');
    assert.deepEqual(args,{ page_id:recordId, property_id:'files', oss_name:'s3/synthetic/report.pdf' });
    downloads++;
    return { data:{base64:Buffer.from('%PDF reported').toString('base64'),mime:'application/pdf'} };
  });
  const archived = await readBuildinSelection({ ...source, roots }, new Set([dbId]), () => {});
  assert.equal(directBuildinFileCount(archived), 1);
  assert.ok(!JSON.stringify(archived).includes('ephemeral-case'));
  const current = mergeBuildinWorkspace({ schema:1,pages:[],databases:[] }, archived);
  assert.equal(JSON.parse(current.databases[0].rows[0].cells.files[1]).referenceOnly, true);
  const edited = structuredClone(current);
  edited.databases[0].rows[0].cells.files[1] = JSON.stringify({name:'Оставить мой файл',source:'listva-file:mine'});
  const ready = await saveDirectBuildinFiles(archived,'local',async file => {
    assert.equal(await file.text(),'%PDF reported');
    return 'listva-file:report';
  },() => {});
  assert.equal(ready.missed,0);
  assert.equal(downloads,1);
  const merged = mergeBuildinWorkspace(current,ready.archive);
  assert.deepEqual(merged.databases[0].rows[0].cells.files.map(v => JSON.parse(v).source),
    ['https://example.test/open.pdf','listva-file:report']);
  assert.strictEqual(mergeBuildinWorkspace(edited,ready.archive),edited);
});

test('workspace connection retains visible roots when one optional catalog section fails temporarily', async () => {
  const section = id(772);
  bridge((action, args) => {
    if (action === 'connect') return { data: { id: id(770), name: 'Школа' } };
    if (action === 'buildin_list_workspace_directory') return { error: 'temporary', status: 503 };
    if (action === 'buildin_list_team_pages' && !args.start_cursor) return { data: {
      results: [{ id: section, title: 'Уже видимая папка', page_type: 'folder' }],
      has_more: true, next_cursor: 'continue',
    } };
    if (action === 'buildin_list_team_pages') return { data: { unexpected: [] } };
    if (action === 'buildin_list_share_pages' || action === 'buildin_list_private_pages') return { data: list([]) };
    assert.fail('Unexpected Buildin action: ' + action);
  });
  const result = await connectBuildin();
  assert.equal(result.restricted, false);
  assert.equal(result.searchIncomplete, true);
  assert.deepEqual(result.roots.map(node => node.id), [section]);
});

test('a repeating search cursor keeps authorized roots and available direct links', async () => {
  const section = id(783);
  let queries = 0;
  bridge((action) => {
    if (action === 'connect') return { data: { restricted:true } };
    if (action === 'buildin_search') {
      queries++;
      return { data: { results:[{ id:section, title:'Доступная страница' }], has_more:true, next_cursor:'repeats' } };
    }
    assert.fail('Unexpected Buildin action: ' + action);
  });
  const result = await connectBuildin();
  assert.equal(queries,2);
  assert.equal(result.searchIncomplete,true);
  assert.deepEqual(result.roots.map(node => node.id),[section]);
});

test('direct import paginates file properties and keeps the readable prefix if a later page is denied', async () => {
  const dbId = id(791), recordId = id(792), propertyId = 'docs';
  const file = (name, filename) => ({name, type:'file', file:{oss_name:'s3/synthetic/' + filename}});
  const a = file('Первый.pdf','a.pdf'), b = file('Второй.pdf','b.pdf');
  const roots = [{ id:dbId, name:'Документы', database:true }];
  for (const blocked of [false,true]) {
    const nativeCalls = [];
    let reads = 0;
    bridge((action, args) => {
      if (action === 'buildin_get_database') return { data:{ id:dbId, title:'Документы', is_inline:false,
        properties:{ docs:{ id:propertyId, name:'Файлы', type:'files' }}}};
      if (action === 'buildin_list_database_views') return { data:list([]) };
      if (action === 'buildin_query_database') return { data:list([{
        id:recordId,parent:{database_id:dbId},title:'Строка',has_children:false,
        properties:{docs:{id:propertyId,type:'files',files:[a],has_more:true}},
      }]) };
      if (action === 'buildin_get_page_property') {
        reads++;
        assert.equal(args.page_id,recordId); assert.equal(args.property_id,propertyId);
        if (!args.start_cursor) return { data:{ object:'list',property_item:{id:propertyId,type:'files'},
          results:[a],next_cursor:'page-2',has_more:true } };
        assert.equal(args.start_cursor,'page-2');
        return blocked ? { error:'no permission',status:403 } : { data:list([b]) };
      }
      assert.equal(action,'inlife_read_buildin_attachment');
      assert.equal(args.page_id,recordId); assert.equal(args.property_id,propertyId);
      nativeCalls.push(args.oss_name);
      return { data:{base64:Buffer.from('%PDF fixture').toString('base64'),mime:'application/pdf'} };
    });
    const archive=await readBuildinSelection({ ...source,roots },new Set([dbId]),()=>{});
    assert.equal(reads,2);
    assert.equal(directBuildinFileCount(archive), blocked ? 1 : 2);
    assert.equal((archive.warnings ?? []).some(w=>w.includes('неполный список файлов')),blocked);
    const ready=await saveDirectBuildinFiles(archive,'local',async file=>'listva-file:' + file.name,()=>{});
    assert.equal(ready.missed,0);
    const names=ready.archive.databases[0].rows[0].cells.docs.map(value=>JSON.parse(value).name);
    assert.deepEqual(names,blocked ? ['Первый.pdf'] : ['Первый.pdf','Второй.pdf']);
    assert.deepEqual(nativeCalls,blocked ? ['s3/synthetic/a.pdf'] : ['s3/synthetic/a.pdf','s3/synthetic/b.pdf']);
  }
});

test('imported duplicate block IDs are repaired deterministically without dropping text or colliding with existing IDs', () => {
  const pageId = 'buildin-' + 'e'.repeat(64)
  const blocks = [
    {id:'repeated',type:'paragraph',content:'first',children:[{id:'repeated',type:'paragraph',content:'nested'}]},
    {id:'repeated',type:'paragraph',content:'second'},
    {id:'block-'+pageId+'-1',type:'paragraph',content:'reserved'},
  ]
  const page = {id:pageId,parentId:null,title:'Imported',blocks,databaseIds:[]}
  const archive = {format:'listva-buildin-1',pages:[page],databases:[],attachments:[]}
  const input = {schema:1,pages:[],databases:[]}
  function collect(items,out=[]) { for(const item of items){out.push([item.id,item.content]);collect(item.children??[],out)}return out }
  const first = mergeBuildinWorkspace(input,archive)
  const output = collect(first.pages[0].blocks)
  assert.deepEqual(output.map(entry=>entry[1]),['first','nested','second','reserved'])
  assert.equal(new Set(output.map(entry=>entry[0])).size,4)
  assert.equal(output[0][0],'repeated')
  assert.equal(output[3][0],'block-'+pageId+'-1')
  assert.deepEqual(mergeBuildinWorkspace(input,archive),first)
  assert.strictEqual(prepareWorkspaceBlocks(first),first)
  assert.deepEqual(collect(prepareWorkspaceBlocks({schema:1,pages:[page],databases:[]}).pages[0].blocks),output)
  assert.strictEqual(mergeBuildinWorkspace(first,archive),first)
})

test('an immediately selected page link reuses metadata once, then rereads it on a later import', async () => {
  let version = 0
  const calls = bridge((action, args) => {
    if (action === 'buildin_get_page') return { data: { id: args.page_id, title: 'Version ' + ++version } }
    assert.equal(action, 'buildin_get_block_children')
    return { data: list([fragment(900, 'body')]) }
  })
  const selected = await buildinPageFromLink(root)
  const direct = { ...source, roots: [selected] }
  assert.equal((await readBuildinSelection(direct, new Set([root]), () => {})).pages[0].title, 'Version 1')
  assert.deepEqual(calls.map(call => call.action), ['buildin_get_page', 'buildin_get_block_children'])
  assert.equal((await readBuildinSelection(direct, new Set([root]), () => {})).pages[0].title, 'Version 2')
  assert.equal(calls.filter(call => call.action === 'buildin_get_page').length, 2)
})

test('link metadata expires before a delayed import and preserves changes made in Buildin', async t => {
  let now = 100000
  t.mock.method(Date, 'now', () => now)
  let current = 'before edit'
  const calls = bridge((action, args) => action === 'buildin_get_page'
    ? { data: { id: args.page_id, title: current } } : { data: list([fragment(901, 'body')]) })
  const selected = await buildinPageFromLink(root)
  now += 60_000
  current = 'after edit'
  const imported = await readBuildinSelection({ ...source, roots: [selected] }, new Set([root]), () => {})
  assert.equal(imported.pages[0].title, current)
  assert.equal(calls.filter(call => call.action === 'buildin_get_page').length, 2)
})

test('direct database link reuses metadata but always reads records and views', async () => {
  const database = id(902), row = id(903)
  const calls = bridge((action) => {
    if (action === 'buildin_get_page') return { error: 'Not a page', status: 404 }
    if (action === 'buildin_get_database') return { data: { id: database, title: 'Linked database', properties: {} } }
    if (action === 'buildin_list_database_views') return { data: list([]) }
    assert.equal(action, 'buildin_query_database')
    return { data: list([{ id: row, title: 'Record', has_children: false }]) }
  })
  const selected = await buildinPageFromLink(database)
  const imported = await readBuildinSelection({ ...source, roots: [selected] }, new Set([database]), () => {})
  assert.equal(imported.databases[0].rows.length, 1)
  assert.deepEqual(calls.map(call => call.action), ['buildin_get_page', 'buildin_get_database', 'buildin_list_database_views', 'buildin_query_database'])
})

test('a new connection invalidates a freshly selected direct link', async () => {
  let current = 'original'
  const calls = bridge((action, args) => {
    if (action === 'connect') return { data: { restricted: true } }
    if (action === 'buildin_search' || action === 'inlife_buildin_list_roots') return { data: list([]) }
    if (action === 'buildin_get_page') return { data: { id: args.page_id, title: current } }
    assert.equal(action, 'buildin_get_block_children')
    return { data: list([fragment(904, 'body')]) }
  })
  const selected = await buildinPageFromLink(root)
  await connectBuildin()
  current = 'updated'
  const imported = await readBuildinSelection({ ...source, roots: [selected] }, new Set([root]), () => {})
  assert.equal(imported.pages[0].title, current)
  assert.equal(calls.filter(call => call.action === 'buildin_get_page').length, 2)
})


test('direct import preserves exact block anchors, nested and table links, styles and unavailable URL fallbacks', async () => {
  const targetId = id(901), tableId = id(902), missing = id(999), compact = value => value.replaceAll('-', '')
  const url = (page, block) => 'https://buildin.ai/' + page + '#' + compact(block)
  const mock = { ...source, roots: [page, { id: child, name: 'Lesson', database: false }] }
  const same = url(root, id(904)), cross = url(child, targetId), unavailable = url(child, missing), wrongPage = url(root, targetId)
  const link = (href, plain_text = 'Named link') => ({ href, plain_text, annotations: { bold: true } })
  bridge((action, args) => {
    if (action === 'buildin_get_page') return { data: { id: args.page_id, title: args.page_id === child ? 'Lesson' : 'Root' } }
    const blocks = args.block_id === child ? [{ id: id(903), type: 'toggle', toggle: { rich_text: [{ plain_text: 'Parent' }], children: [fragment(901, 'Target')] } }]
      : [fragment(904, 'Same page target'), { id: id(905), type: 'paragraph', paragraph: { rich_text: [link(same), link(cross), link(unavailable), link(wrongPage), link('https://buildin.ai/' + child + '?block=' + targetId),
        { type: 'mention', plain_text: 'Mention', mention: { type: 'block', block: { id: targetId, page_id: child } } }, { type: 'mention', plain_text: 'Page mention', mention: { type: 'page', page: { id: child } }, href: cross }, link('https://example.test/' + child + '#' + targetId), { type: 'mention', mention: { type: 'page', page: { id: child } }, annotations: { italic: true } }, { type:'mention', plain_text:'Custom page name', mention: { type:'page', page:{id:child} } }] } },
        { id: tableId, type: 'table', table: { children: [{ id: id(906), type:'table_row', table_row: { cells: [[link(cross, 'Cell')]] } }] } }]
    return { data: list(blocks) }
  })
  const archive = await readBuildinSelection(mock, new Set([root, child]), () => {})
  const workspace = mergeBuildinWorkspace({ schema: 1, pages: [], databases: [] }, archive)
  const from = workspace.pages.find(page => page.title === 'Root'), to = workspace.pages.find(page => page.title === 'Lesson')
  const [sameLink, nested, unknown, wrong, query, mention, mentionHref, external, unnamed, named] = from.blocks[1].content
  for (const part of [nested, query, mention, mentionHref, from.blocks[2].content.rows[0].cells[0].content[0]]) {
    assert.equal(part.type, 'listvaPageLink'); assert.equal(part.props.pageId, to.id); assert.equal(part.props.blockId, to.blocks[0].children[0].id); assert.equal(part.props.keepInline, true)
  }
  assert.equal(sameLink.props.pageId, from.id); assert.equal(sameLink.props.blockId, from.blocks[0].id)
  assert.equal(nested.content[0].text, 'Named link'); assert.equal(nested.content[0].styles.bold, true)
  assert.equal(unnamed.content[0].text, 'Lesson'); assert.equal(unnamed.content[0].styles.italic, true); assert.equal(named.content[0].text, 'Custom page name');
  assert.equal(unknown.href, unavailable); assert.equal(wrong.href, wrongPage); assert.equal(external.type, 'link')
  const old = { ...to, blocks: [{ ...to.blocks[0], children: [{ ...to.blocks[0].children[0], id: 'old-path-id' }] }] }
  const combined = mergeBuildinWorkspace({ schema: 1, pages: [old], databases: [] }, archive)
  assert.deepEqual(combined.pages.find(page => page.id === to.id), old)
  assert.equal(combined.pages.find(page => page.id === from.id).blocks[1].content[1].href, cross)
})


test('legacy partial import resumes without changing old IDs and leaves unverified old targets external', async () => {
  const target = id(930), href = 'https://buildin.ai/' + root + '#' + target
  const first = fragment(930, 'Old target')
  const second = { id: id(931), type: 'paragraph', paragraph: { rich_text: [{ plain_text: 'Old reference', href }] } }
  bridge((action, args) => action === 'buildin_get_page' ? { data: { id: root, title: 'Root' } } : { data: list([first, second]) })
  const incoming = await readBuildinSelection(source, new Set([root]), () => {})
  const pageId = incoming.pages[0].id
  const old = { ...incoming.pages[0], buildinPartialPrefix: 1, blocks: [{ ...incoming.pages[0].blocks[0], id: 'block-' + pageId + '-0' }] }
  const result = mergeBuildinWorkspace({ schema: 1, pages: [old], databases: [] }, incoming)
  assert.equal(result.pages[0].buildinPartialPrefix, undefined)
  assert.equal(result.pages[0].blocks[0].id, old.blocks[0].id)
  assert.equal(result.pages[0].blocks[1].content[0].href, href)
  assert.strictEqual(mergeBuildinWorkspace({ schema: 1, pages: [{ ...old, blocks: [{ ...old.blocks[0], content: 'edited' }] }], databases: [] }, incoming).pages[0].blocks.length, 1)
})

test('page-scoped empty MCP catalog falls back to documented readable roots without workspace listing', async () => {
  const calls = bridge((action, args) => {
    if (action === 'connect') return { data: { id: source.id, credential: { resource_scope: 'pages' } } }
    if (action === 'buildin_search') { assert.equal(args.query, undefined); return { data: list([]) } }
    if (action === 'inlife_buildin_list_roots') return { data: list([{ id: root, title: '中文测试' }]) }
    assert.fail(action)
  })
  const result = await connectBuildin()
  assert.equal(result.restricted, true)
  assert.deepEqual(result.roots.map(node => node.name), ['中文测试'])
  assert.deepEqual(calls.map(call => call.action), ['connect','buildin_search','inlife_buildin_list_roots'])
})

test('restricted catalog supports title lookup even if unfiltered discovery is empty', async () => {
  bridge((action, args) => {
    assert.equal(action, 'buildin_search')
    assert.equal(args.query, '中文测试')
    return { data: list([{ id: root, title: '中文测试' }]) }
  })
  assert.equal((await searchBuildinPages(' 中文测试 '))[0].id, root)
})
