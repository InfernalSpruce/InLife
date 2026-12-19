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
  input: { direct: './src/buildinDirect.ts', archive: './src/buildinImport.ts' },
  plugins: [{ name: 'ignore-css', resolveId: id => id.endsWith('.css') ? '\0empty-css' : null, load: id => id === '\0empty-css' ? 'export {}' : null }],
  platform: 'node',
  onLog(level, log, handler) { if (log.code !== 'MODULE_LEVEL_DIRECTIVE') handler(level, log) },
})
await bundle.write({ dir: directory, format: 'esm', intro: 'import.meta.env = {};', entryFileNames: '[name].mjs', chunkFileNames: '[name]-[hash].mjs' })
await bundle.close()
globalThis.window = globalThis; globalThis.IntersectionObserver = class {}; globalThis.ResizeObserver = class {};
const { connectBuildin, readBuildinSelection, buildinPageFromLink } = await import(pathToFileURL(join(directory, 'direct.mjs')))
const { buildinSpaceId, mergeBuildinWorkspace, readBuildinArchive } = await import(pathToFileURL(join(directory, 'archive.mjs')))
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
  for (const templates of [[null], [template, template], [{ ...template, blocks: [{ type: 'unknownExample' }] }]]) {
    await assert.rejects(inspect({ ...base, databases: [{ ...database, templates }] }), /повреждён шаблон записи базы/)
  }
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


test('imports two related databases, paginates relation values and keeps rollup definitions', async () => {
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
      return args.start_cursor ? { data: list([row(task2)]) }
        : { data: { results: [row(task1)], has_more: true, next_cursor: 'relations-2' } }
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


test('repairs only the confirmed Buildin copy prefix and does not erase existing notes', async () => {
  const pid = n => 'buildin-' + String(n).repeat(64)
  const make = (id, title) => ({ id, title, parentId: null, databaseIds: [], blocks: [] })
  const archive = { format: 'listva-buildin-1', pages: [make(pid(1), '副本副本Подготовка'),
    make(pid(2), '副本工作计划'), make(pid(3), 'Русский 中文'), make(pid(4), 'Подготовка'),
    make(pid(5), '副本 — 2026: Проекты'), make(pid(6), '副本 — 📅 План'), make(pid(7), '副本 2026')], databases: [], attachments: [] }
  const parsed = (await readBuildinArchive(archiveFile(JSON.stringify(archive)))).archive
  assert.deepEqual(parsed.pages.map(p => p.title), ['Подготовка', '副本工作计划', 'Русский 中文', 'Подготовка', '2026: Проекты', '📅 План', '副本 2026'])
  const current = { schema: 1, pages: [{ ...archive.pages[0], blocks: [{ type: 'paragraph', content: 'Local note' }] },
    make(pid(2), 'Моё переименование')], databases: [] }
  const merged = mergeBuildinWorkspace(current, parsed)
  assert.equal(merged.pages[0].title, 'Подготовка')
  assert.deepEqual(merged.pages[0].blocks, current.pages[0].blocks)
  assert.equal(merged.pages[1].title, 'Моё переименование')
  assert.equal(merged.pages.length, 7)
  assert.strictEqual(mergeBuildinWorkspace(merged, parsed), merged)
  const invalid = new File([zipSync({ 'manifest.json': new Uint8Array([0x7b, 0xff, 0x7d]) })], 'broken.zip')
  await assert.rejects(readBuildinArchive(invalid), /кодировка/)
})

test('one inline database appears only at its source placement and repeated rows keep stable IDs', async () => {
  const dbId = id(401), rowId = id(402)
  const mockSource = { ...source, roots: [{ id: dbId, name: 'DB', database: true }, page] }
  const record = { id: rowId, has_children: false, title: '错误标题', properties: {
    title: { id: 'title', type: 'title', title: [{
      type: 'text', plain_text: '错误标题', text: { content: '副本Проект' },
    }] },
  } }
  bridge((action, args) => {
    if (action === 'buildin_get_database') return { data: { title: 'DB', is_inline: true, properties: {} } }
    if (action === 'buildin_list_database_views') return { data: list([]) }
    if (action === 'buildin_query_database') return { data: list([record, record]) }
    if (action === 'buildin_get_page') return { data: { id: args.page_id, title: 'Root' } }
    assert.equal(action, 'buildin_get_block_children')
    return { data: list([{ id: id(403), type: 'child_database', child_database: { database_id: dbId, title: 'DB' } },
      { id: id(404), type: 'child_database', child_database: { database_id: dbId, title: 'DB' } }]) }
  })
  const archive = await readBuildinSelection(mockSource, new Set([root, dbId]), () => {})
  const parent = archive.pages.find(p => p.title === 'Root')
  assert.equal(archive.pages.length, 2)
  assert.equal(archive.pages.find(p => p.title === 'Проект').parentId, parent.id)
  assert.equal(archive.databases[0].rows.length, 1)
  assert.equal(parent.blocks.length, 1)
  assert.equal(parent.blocks[0].props.databaseId, archive.databases[0].id)
})

test('explicitly selecting a child and its parent preserves one nested page', async () => {
  const mockSource = { ...source, roots: [{ id: child, name: 'Child', database: false }, page] }
  bridge((action, args) => {
    if (action === 'buildin_get_page') return { data: { id: args.page_id, title: args.page_id === child ? 'Child' : 'Root' } }
    return { data: list(args.block_id === root ? [{ id: id(610), type: 'child_page', child_page: { page_id: child } }] : []) }
  })
  const archive = await readBuildinSelection(mockSource, new Set([root, child]), () => {})
  assert.equal(archive.pages.length, 2)
  assert.equal(archive.pages.find(p => p.title === 'Child').parentId, archive.pages.find(p => p.title === 'Root').id)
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

test('selected-page connection can import by link if automatic search is unavailable', async () => {
  const mock = { id: root, title: 'Разрешённая страница' }
  bridge((action, args) => {
    if (action === 'connect') return { data: { restricted: true } }
    if (action === 'buildin_search') return { error: 'Unsupported tool', status: 501 }
    if (action === 'buildin_get_page' && args.page_id === root) return { data: mock }
    if (action === 'buildin_list_pages' && args.parent_id === root) return { error: 'Unsupported tool', status: 501 }
    if (action === 'buildin_get_block_children' && args.block_id === root) return { data: list([fragment(10, 'Разрешённый текст')]) }
    if (action === 'buildin_get_page' || action === 'buildin_get_database') return { error: 'No permission', status: 403 }
    assert.fail('Unexpected Buildin action: ' + action)
  })
  const chosen = await connectBuildin()
  assert.equal(chosen.restricted, true)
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
  for (const block of archive.pages.find(page => page.title === 'Root').blocks) {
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
