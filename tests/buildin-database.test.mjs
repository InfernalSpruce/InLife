import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { test } from 'node:test'
import { rolldown } from 'rolldown'

const directory = await mkdtemp(join(tmpdir(), 'inlife-buildin-db-'))
test.after(() => rm(directory, { recursive: true, force: true }))
const bundled = await rolldown({
  input: { schema: './src/buildinDatabase.ts', views: './src/buildinDatabaseView.ts', values: './src/fieldValues.ts', rules: './src/databaseRules.ts' },
  platform: 'node',
})
await bundled.write({ dir: directory, format: 'esm', entryFileNames: '[name].mjs', chunkFileNames: '[name]-[hash].mjs' })
await bundled.close()
const { buildinDatabaseFields, buildinRecordCells, checkBuildinDatabaseLinks } = await import(pathToFileURL(join(directory, 'schema.mjs')))
const { buildinDatabaseView } = await import(pathToFileURL(join(directory, 'views.mjs')))
const { recordFieldValue, fieldDisplayValue } = await import(pathToFileURL(join(directory, 'values.mjs')))
const { compareCells, filterPlan, matchesFilter, matchesFilterPlan, ruleFieldKind } = await import(pathToFileURL(join(directory, 'rules.mjs')))

const id = n => '00000000-0000-4000-8000-' + String(n).padStart(12, '0')
const mapId = async value => 'local:' + value
const rel = { id: 'projects', type: 'relation', name: 'Проекты', relation: { database_id: id(2), synced_property_id: 'back' } }
const rollup = (name, operation, field = 'cost') => ({
  id: name, type: 'rollup', rollup: { relation_property_id: 'projects', rollup_property_id: field, function: operation },
})
const refs = { id: 'projects', type: 'relation', relation: [{ id: id(3) }, { id: id(4) }, { id: id(3) }] }
const calc = (id, value) => ({ id, type: 'rollup', rollup: value })
const page = (id, title) => ({ id, title, icon: 'file', parentId: null, databaseIds: [], blocks: [] })
const row = (pageId, cells) => ({ id: pageId, pageId, cells })

test('fields match stable property IDs, preserve statuses, format and file names', async () => {
  const warnings = new Set()
  const schema = await buildinDatabaseFields({
    legacyTitle: { type: 'title', name: 'Название записи' },
    projects: rel, sum: rollup('sum', 'sum'), median: rollup('median', 'median'),
    statusId: { type: 'status', name: 'Этап', status: { options: [{ id: 'stage', name: 'Готово', color: 'green' }] } },
    files: { type: 'files', name: 'Файлы' },
    budget: { type: 'number', name: 'Бюджет', number: { format: 'ruble' } },
    starts: { type: 'date', name: 'Период' },
  }, mapId, warning => warnings.add(warning))
  assert.equal(schema.titleFieldId, 'legacyTitle')
  assert.equal(schema.titleFieldName, 'Название записи')
  const lookup = Object.fromEntries(schema.fields.map(field => [field.id, field]))
  assert.equal(lookup.projects.targetDatabaseId, await mapId(id(2)))
  assert.equal(lookup.sum.kind, 'rollup')
  assert.equal(lookup.sum.rollupOperation, 'sum')
  assert.equal(lookup.median.rollupOperation, 'snapshot')
  assert.equal(lookup.statusId.kind, 'select')
  assert.deepEqual(lookup.statusId.optionColors, { 'Готово': 'green' })
  assert.equal(lookup.budget.numberFormat, 'RUB')
  const cells = await buildinRecordCells(schema.fields, {
    'Old label': refs,
    'Renamed label': { id: 'statusId', type: 'status', status: { id: 'stage', name: 'Готово' } },
    sum: calc('sum', { type: 'number', number: 825 }),
    median: calc('median', { type: 'number', number: 0 }),
    files: { type: 'files', files: [{ type: 'external', external: { url: 'https://example.test/test.pdf' }, name: 'План.pdf' }] },
    starts: { type: 'date', date: { start: '2026-04-04T10:00:00+03:00', end: '2026-04-04T12:00:00+03:00' } },
  }, mapId, warning => warnings.add(warning))
  assert.deepEqual(cells.projects, [await mapId(id(3)), await mapId(id(4))])
  assert.equal(cells.statusId, 'Готово')
  assert.equal(cells.sum, 825)
  assert.equal(cells.median, 0)
  assert.equal(cells.starts, '2026-04-04T10:00:00+03:00|2026-04-04T12:00:00+03:00')
  assert.deepEqual(JSON.parse(cells.files[0]), { name: 'План.pdf', source: 'https://example.test/test.pdf' })
  assert.ok([...warnings].some(message => message.includes('без пересчёта')))
})

test('private database file name falls back to original encoded basename when metadata is missing', async () => {
  const schema = await buildinDatabaseFields({ files: { type: 'files', name: 'Files' } }, mapId, () => {})
  const captured = []
  const cells = await buildinRecordCells(schema.fields, { files: { type: 'files', files: [
    { type: 'file', file: { oss_name: 's3/private/Report+%E8%B5%84%E6%96%99.pdf' } },
    { type: 'file', name: 'Custom.pdf', file: { oss_name: 's3/private/Other.pdf' } },
  ] } }, mapId, () => {}, undefined, 'https://buildin.ai/docs/test', undefined, asset => (captured.push(asset), true))
  assert.deepEqual(captured.map(asset => asset.name), ['Report 资料.pdf', 'Custom.pdf'])
  assert.deepEqual(cells.files.map(value => JSON.parse(value).name), captured.map(asset => asset.name))
})

test('cross-database rollups recalculate actual linked rows, not their imported snapshots', async () => {
  const source = await buildinDatabaseFields({
    projects: rel,
    sum: rollup('sum', 'sum'), count: rollup('count', 'count'), average: rollup('average', 'average'),
    unique: rollup('unique', 'show_unique', 'legacy-title'), snapshot: rollup('snapshot', 'median'),
  }, mapId, () => {})
  const cells = await buildinRecordCells(source.fields, {
    projects: refs, sum: calc('sum', { type: 'number', number: 999 }), snapshot: calc('snapshot', { type: 'number', number: 12.5 }),
  }, mapId, () => {})
  const p3 = page(await mapId(id(3)), 'Марс')
  const p4 = page(await mapId(id(4)), 'Луна')
  const target = { id: await mapId(id(2)), name: 'Projects', sourceTitleFieldId: 'legacy-title', fields: [{ id: 'cost', name: 'Стоимость', kind: 'number' }],
    rows: [row(p3.id, { cost: 8 }), row(p4.id, { cost: 16 })] }
  const database = { id: await mapId(id(1)), name: 'Tasks', fields: source.fields, rows: [row('task', cells)] }
  const context = { row: database.rows[0], fields: source.fields, databases: [database, target], pages: new Map([[p3.id, p3], [p4.id, p4]]), scope: 'local' }
  const read = field => recordFieldValue(source.fields.find(item => item.id === field), context)
  assert.equal(read('sum'), 24)
  assert.equal(read('count'), 2)
  assert.equal(read('average'), 12)
  assert.deepEqual(read('unique'), ['Марс', 'Луна'])
  assert.equal(read('snapshot'), 12.5)
  target.rows = [row(p3.id, { cost: 12 }), target.rows[1]]
  assert.equal(read('sum'), 28)
  target.rows = [target.rows[0]]
  assert.equal(read('sum'), 999, 'a missing row cannot silently change the Buildin result')
  const warnings = new Set()
  checkBuildinDatabaseLinks([database, target], warning => warnings.add(warning))
  assert.ok([...warnings].some(message => message.includes('недоступна')))
  context.databases = [database]
  assert.equal(read('sum'), 999, 'linked database may be imported later')
  context.allowImportedSnapshot = false
  assert.equal(read('sum'), undefined, 'public views do not use source snapshots')
})

test('truncated relation requests full Buildin value only when needed', async () => {
  const source = await buildinDatabaseFields({ projects: rel, count: rollup('count', 'count') }, mapId, () => {})
  const original = { projects: { ...refs, has_more: true }, count: calc('count', { type: 'number', number: 5 }) }
  const calls = []
  const complete = await buildinRecordCells(source.fields, original, mapId, assert.fail, async field => {
    calls.push(field); return [id(6), { id: id(99), type: 'relation', relation: { id: id(7) } }]
  })
  assert.deepEqual(calls, ['projects'])
  assert.deepEqual(complete.projects, [await mapId(id(6)), await mapId(id(7))])
  const warnings = new Set()
  const incomplete = await buildinRecordCells(source.fields, original, mapId, warning => warnings.add(warning), async () => undefined)
  assert.equal(incomplete['!buildin-partial:projects'], JSON.stringify(incomplete.projects))
  assert.equal(incomplete.count, 5)
  assert.ok([...warnings].some(message => message.includes('неполную связь')))
})

test('an omitted Buildin relation is not treated as an explicit empty relation', async () => {
  const { fields } = await buildinDatabaseFields({ projects: rel, count: rollup('count', 'count') }, mapId, () => {})
  const warnings = new Set()
  const missing = await buildinRecordCells(fields, { count: calc('count', { type: 'number', number: 2 }) }, mapId, warning => warnings.add(warning))
  const explicit = await buildinRecordCells(fields, {
    projects: { id: 'projects', type: 'relation', relation: [] }, count: calc('count', { type: 'number', number: 2 }),
  }, mapId, assert.fail)
  const target = { id: await mapId(id(2)), fields: [], rows: [] }
  const context = { fields, databases: [target], pages: new Map() }
  assert.equal(missing['!buildin-partial:projects'], '[]')
  assert.ok([...warnings].some(message => message.includes('неполную связь')))
  assert.equal(recordFieldValue(fields[1], { ...context, row: row('owner', missing) }), 2)
  assert.equal(recordFieldValue(fields[1], { ...context, row: row('owner', explicit) }), 0)
})

test('an unrecognized relation entry does not turn a partial result into a complete rollup', async () => {
  const { fields } = await buildinDatabaseFields({ projects: rel, count: rollup('count', 'count') }, mapId, () => {})
  const warnings = new Set()
  const cells = await buildinRecordCells(fields, {
    projects: { id: 'projects', type: 'relation', relation: [{ id: id(3) }, { type: 'relation', relation: null }] },
    count: calc('count', { type: 'number', number: 2 }),
  }, mapId, warning => warnings.add(warning))
  const recognized = await mapId(id(3))
  const linked = page(recognized, 'Project')
  const target = { id: await mapId(id(2)), fields: [], rows: [row(recognized, {})] }
  assert.deepEqual(cells.projects, [recognized])
  assert.equal(cells['!buildin-partial:projects'], JSON.stringify([recognized]))
  assert.ok([...warnings].some(message => message.includes('неполную связь')))
  assert.equal(recordFieldValue(fields[1], { fields, row: row('owner', cells), databases: [target], pages: new Map([[recognized, linked]]) }), 2)
})

test('rollups over relations and files display names instead of internal IDs or serialized paths', () => {
  const parent = { id: 'projects', kind: 'relation', targetDatabaseId: 'target' }
  const link = { id: 'owner', kind: 'relation', targetDatabaseId: 'contacts' }
  const files = { id: 'files', kind: 'files' }
  const values = (id, field, operation) => ({ id, kind: 'rollup', relationId: parent.id, rollupFieldId: field.id, rollupOperation: operation })
  const owners = values('owners', link, 'unique'), names = values('filenames', files, 'values')
  const target = { id: 'target', fields: [link, files], rows: [
    row('a', { owner: ['staff', 'hidden'], files: [JSON.stringify({ name: 'План.pdf', source: 'listva-file:some-id' })] }),
    row('b', { owner: ['staff'] }),
  ] }
  const pages = new Map([['a', page('a', 'A')], ['b', page('b', 'B')], ['staff', page('staff', 'Анна')],
    ['hidden', { ...page('hidden', 'В корзине'), trashed: true }]])
  const context = { row: row('owner', { projects: ['a', 'b'] }), fields: [parent, owners, names], pages, databases: [target] }
  assert.deepEqual(recordFieldValue(owners, context), ['Анна'])
  assert.deepEqual(recordFieldValue(names, context), ['План.pdf'])
})

test('nested rollups read computed fields without recursively following cycles', () => {
  const sourceItem = page('source', 'Проект')
  const taskItem = page('task', 'Задача')
  const cost = { id: 'cost', name: 'Цена', kind: 'formula', expression: '[Ставка] * 2' }
  const rate = { id: 'rate', name: 'Ставка', kind: 'number' }
  const sum = { id: 'sum', name: 'Сумма', kind: 'rollup', relationId: 'tasks', rollupFieldId: 'cost' }
  const source = { id: 'projects', fields: [{ id: 'tasks', kind: 'relation', targetDatabaseId: 'tasks' }, sum], rows: [row('source', { tasks: ['task'] })] }
  const tasks = { id: 'tasks', fields: [cost, rate], rows: [row('task', { rate: 10, projects: ['source'] })] }
  const context = { row: source.rows[0], page: sourceItem, fields: source.fields, databases: [source, tasks],
    pages: new Map([['source', sourceItem], ['task', taskItem]]), scope: 'local' }
  assert.equal(recordFieldValue(sum, context), 20)
  tasks.fields = [{ id: 'projects', kind: 'relation', targetDatabaseId: 'projects' },
    { id: 'cost', name: 'Цена', kind: 'rollup', relationId: 'projects', rollupFieldId: 'sum' }]
  assert.equal(recordFieldValue(sum, context), undefined)
})

test('Buildin views keep property IDs, nested filter semantics, choice labels and descending sorts', async () => {
  const option = id(148)
  const schema = {
    heading: { id: 'legacy-id', type: 'title', name: 'Название записи' },
    phaseAlias: { id: 'phase', type: 'select', name: 'Этап', select: { options: [{ id: option, name: 'Готово' }] } },
    created: { id: 'created', type: 'date', name: 'Начало' },
    finish: { id: 'finish', type: 'date', name: 'Финиш' },
  }
  const { fields, titleFieldId } = await buildinDatabaseFields(schema, mapId, assert.fail)
  const raw = {
    id: 'view-1', type: 'table', title: 'В работе',
    property_layout: [{ property_id: 'legacy-id', visible: true, width: 260 }, { property_id: 'phase', visible: false }],
    sorts: [{ property: 'phase', direction: 'desc' }],
    config: { wrap: true, freeze_column_index: 0 },
    filter: { type: 'group', operator: 'and', filters: [
      { type: 'filter', property: 'phase', operator: 'eq', value: option.replaceAll('-', '') },
      { type: 'group', operator: 'or', filters: [
        { type: 'filter', property: 'heading', operator: 'startsWith', value: 'A' },
        { type: 'filter', property: 'heading', operator: 'endsWith', value: 'Z' },
      ] },
    ] },
  }
  const view = buildinDatabaseView(raw, 0, fields, schema, titleFieldId, assert.fail)
  assert.deepEqual(view.fieldOrder, ['title', 'phase'])
  assert.deepEqual(view.hiddenFieldIds, ['phase'])
  assert.deepEqual(view.columnWidths, { title: 260 })
  assert.deepEqual(view.pinnedFieldIds, ['title'])
  assert.equal(view.wrapContent, true)
  assert.equal(view.sorts[0].direction, 'desc')
  assert.equal(view.filterMode, 'all')
  assert.equal(view.filters[0].value, 'Готово')
  assert.equal(view.filterGroups[0].mode, 'any')
  assert.deepEqual(view.filterGroups[0].rules.map(rule => [rule.fieldId, rule.operator]), [['title', 'starts'], ['title', 'ends']])
  const timeline = buildinDatabaseView({ type: 'timeline', config: { start_property_id: 'created', end_property_id: 'finish' } }, 1,
    fields, schema, titleFieldId, assert.fail)
  assert.equal(timeline.displayFieldId, 'created')
  assert.equal(timeline.endFieldId, 'finish')
  const warnings = []
  const unsupported = buildinDatabaseView({ ...raw, filter: { type: 'group', operator: 'or', filters: [
    { type: 'filter', property: 'phase', operator: 'eq', value: option.replaceAll('-', '') },
    { type: 'filter', property: 'phase', operator: 'in', value: 'option-1,option-2' },
  ] } }, 0, fields, schema, titleFieldId, warning => warnings.push(warning))
  assert.equal(unsupported.filters, undefined, 'do not silently change a group by dropping half of its conditions')
  assert.equal(warnings.length, 1)
})

test('an imported date rollup does not resurrect its snapshot after the relation is cleared', () => {
  const definition = { id: 'earliest', kind: 'rollup', importedRollup: true,
    rollupOperation: 'earliest', relationId: 'projects', rollupFieldId: 'deadline' }
  const projects = { id: 'projects', kind: 'relation', targetDatabaseId: 'project-db' }
  const deadline = { id: 'deadline', kind: 'date' }
  const old = '2026-03-20'
  const pages = new Map([['p', page('p', 'Project')]])
  const target = { id: 'project-db', fields: [deadline], rows: [row('p', { deadline: '2026-04-04' })] }
  const context = { row: row('owner', { projects: [], earliest: old }), fields: [projects, definition],
    pages, databases: [target], scope: '' }
  assert.equal(recordFieldValue(definition, context), undefined)
  assert.equal(recordFieldValue(definition, { ...context, row: row('owner', { projects: ['p'], earliest: old }) }), '2026-04-04')
  assert.equal(recordFieldValue(definition, { ...context, row: row('owner', { projects: ['not-granted'], earliest: old }) }), old)
})

test('Buildin property UUID variants preserve record values, linked rollups and view layout', async () => {
  const relationId = id(200), costId = id(201)
  const compact = id => id.replaceAll('-', '')
  const schema = {
    projects: { ...rel, id: relationId },
    total: { ...rollup('total', 'sum'), rollup: { ...rollup('total', 'sum').rollup,
      relation_property_id: compact(relationId), rollup_property_id: compact(costId) } },
  }
  const { fields } = await buildinDatabaseFields(schema, mapId, () => {})
  const cells = await buildinRecordCells(fields, {
    'Old localized name': { ...refs, id: compact(relationId), relation: [{ id: id(3) }] },
    total: calc('total', { type: 'number', number: 999 }),
  }, mapId, assert.fail)
  const linked = page(await mapId(id(3)), 'Project')
  const target = { id: await mapId(id(2)), fields: [{ id: costId, kind: 'number' }], rows: [row(linked.id, { [costId]: 7 })] }
  assert.deepEqual(cells[relationId], [linked.id])
  assert.equal(recordFieldValue(fields[1], { row: row('task', cells), fields, databases: [target], pages: new Map([[linked.id, linked]]) }), 7)
  const view = buildinDatabaseView({ type: 'table', property_layout: [{ property_id: compact(relationId), width: 180 }] }, 0, fields, schema, undefined, assert.fail)
  assert.deepEqual(view.columnWidths, { [relationId]: 180 })
})

test('compact and dashed Buildin IDs identify the same database and related record', async () => {
  const { fields } = await buildinDatabaseFields({ projects: { ...rel, relation: { database_id: id(2).replaceAll('-', '') } } },
    mapId, () => {})
  const cells = await buildinRecordCells(fields, { projects: { ...refs, relation: [
    { id: id(3).replaceAll('-', '') }, { id: id(3) },
  ] } }, mapId, () => {})
  assert.equal(fields[0].targetDatabaseId, await mapId(id(2)))
  assert.deepEqual(cells.projects, [await mapId(id(3))])
})

test('trashed linked records are excluded from imported rollups until restored', () => {
  const active = page('active', 'Active')
  const trashed = { ...page('trash', 'Trash'), trashed: true }
  const link = { id: 'projects', kind: 'relation', targetDatabaseId: 'target' }
  const value = { id: 'total', kind: 'rollup', importedRollup: true, relationId: link.id, rollupFieldId: 'cost', rollupOperation: 'sum' }
  const target = { id: 'target', fields: [{ id: 'cost', kind: 'number' }], rows: [row(active.id, { cost: 8 }), row(trashed.id, { cost: 16 })] }
  const cells = { [link.id]: [active.id, trashed.id], [value.id]: 999 }
  const context = { row: row('task', cells), fields: [link, value], databases: [target], pages: new Map([[active.id, active], [trashed.id, trashed]]) }
  assert.equal(recordFieldValue(value, context), 8)
  const partialKey = '!buildin-partial:projects'
  cells[partialKey] = JSON.stringify(cells.projects)
  assert.equal(recordFieldValue(value, context), undefined, 'cannot use an old source total or guess a partial total')
  context.pages.set(trashed.id, { ...trashed, trashed: false })
  assert.equal(recordFieldValue(value, context), 999, 'the source snapshot is usable again after restoring all known links')
  delete cells[partialKey]
  assert.equal(recordFieldValue(value, context), 24)
  context.pages.delete(trashed.id)
  assert.equal(recordFieldValue(value, context), 999, 'a page missing from the import is not known to be deleted')
  context.hiddenPageIds = new Set([trashed.id])
  assert.equal(recordFieldValue(value, context), 8, 'the real table passes visible pages and IDs known to be hidden')
})

test('a nested rollup skips a genuinely empty inner average, not a missing or unresolved calculation', () => {
  const links = { id: 'projects', kind: 'relation', targetDatabaseId: 'projects' }
  const total = { id: 'total', kind: 'rollup', relationId: links.id, rollupFieldId: 'average', rollupOperation: 'sum' }
  const tasks = { id: 'tasks', kind: 'relation', targetDatabaseId: 'tasks' }
  const average = { id: 'average', kind: 'rollup', relationId: tasks.id, rollupFieldId: 'cost', rollupOperation: 'average' }
  const projects = { id: 'projects', fields: [tasks, average], rows: [
    row('a', { tasks: ['task'] }), row('b', { tasks: [] }),
  ] }
  const tasksDb = { id: 'tasks', fields: [{ id: 'cost', kind: 'number' }], rows: [row('task', { cost: 8 })] }
  const pages = new Map(['a', 'b', 'task'].map(id => [id, page(id, id)]))
  const context = { row: row('owner', { projects: ['b', 'a'] }), fields: [links, total], pages, databases: [projects, tasksDb] }
  assert.equal(recordFieldValue(total, context), 8)
  assert.equal(recordFieldValue(total, { ...context, databases: [projects] }), undefined)
})

test('date sorting orders events by their displayed start time within the same day', () => {
  const early = '2026-04-04T09:30:00+03:00|2026-04-04T16:00:00+03:00'
  const late = '2026/04/04 10:00'
  assert.ok(compareCells(early, late, 'date', 'asc') < 0)
  assert.ok(compareCells(early, late, 'date', 'desc') > 0)
  assert.ok(compareCells('2026-04-04', early, 'date', 'asc') < 0)
  assert.ok(compareCells(early, undefined, 'date', 'desc') < 0)
  assert.ok(compareCells('2026-04-05T05:30:00Z', late, 'date', 'asc') > 0)
})

test('Buildin schemas deduplicate two UUID spellings and do not read a different field by its reused label', async () => {
  const propId = id(401)
  const { fields } = await buildinDatabaseFields({
    first: { id: propId, type: 'number', name: 'Amount' },
    repeated: { id: propId.replaceAll('-', ''), type: 'number', name: 'Old amount' },
    second: { id: id(403), type: 'number', name: 'Quantity' },
  }, mapId, () => {})
  assert.deepEqual(fields.map(field => field.id), [propId, id(403)])
  const cells = await buildinRecordCells(fields, {
    Amount: { id: id(402), type: 'number', number: 30 },
    Quantity: { type: 'number', number: 12 },
  }, mapId, assert.fail)
  assert.equal(Object.hasOwn(cells, propId), false)
  assert.equal(cells[id(403)], 12)
})

test('text equality filters preserve significant leading zeroes while sorting stays natural', () => {
  const rule = { id: 'filter', fieldId: 'identifier', operator: 'eq', value: 'PR-001' }
  assert.equal(matchesFilter(rule, 'pr-001', 'text'), true)
  assert.equal(matchesFilter(rule, 'PR-1', 'text'), false)
  assert.equal(matchesFilter({ ...rule, operator: 'neq' }, 'PR-1', 'text'), true)
  assert.ok(compareCells('PR-2', 'PR-10', 'text', 'asc') < 0)
})

test('Buildin views retain typed numeric, checkbox and date rollup filters', () => {
  const fields = [
    { id: 'budget', kind: 'number' }, { id: 'delivered', kind: 'checkbox' },
    { id: 'deadline', kind: 'rollup', rollupOperation: 'latest' },
    { id: 'sum', kind: 'rollup', rollupOperation: 'sum' },
  ]
  const view = buildinDatabaseView({ type: 'table', filter: { type: 'group', operator: 'and', filters: [
    { property: 'budget', operator: 'gte', value: 0 },
    { property: 'delivered', operator: 'eq', value: false },
    { property: 'deadline', operator: 'lt', value: '2026/04/12' },
    { property: 'sum', operator: 'gt', value: 2 },
  ] } }, 1, fields, {}, undefined, assert.fail)
  assert.deepEqual(view.filters.map(rule => [rule.fieldId, rule.operator, rule.value]), [
    ['budget', 'gte', '0'], ['delivered', 'eq', 'false'], ['deadline', 'lt', '2026-04-12'], ['sum', 'gt', '2'],
  ])
  assert.equal(matchesFilter(view.filters[2], '2026-04-10T12:00:00Z', ruleFieldKind(fields[2])), true)
  assert.equal(matchesFilter(view.filters[2], '2026-04-13T12:00:00Z', ruleFieldKind(fields[2])), false)
})

test('a view resolves both spellings of a deduplicated Buildin field UUID to one local column', () => {
  const propId = id(401), compact = propId.replaceAll('-', '')
  const fields = [{ id: propId, name: 'Amount', kind: 'number' }]
  const schema = { first: { id: propId, type: 'number' }, repeated: { id: compact, type: 'number' } }
  const view = buildinDatabaseView({ type: 'table', property_layout: [
    { property_id: compact, width: 150 },
  ], sorts: [{ property: compact, direction: 'ascending' }],
  filter: { property: compact, operator: 'gte', value: 0 } }, 1, fields, schema, undefined, assert.fail)
  assert.deepEqual(view.fieldOrder, [propId])
  assert.equal(view.columnWidths[propId], 150)
  assert.equal(view.sorts[0].fieldId, propId)
  assert.equal(view.filters[0].fieldId, propId)
})

test('nested groups with the same operator do not make a Buildin filter disappear', () => {
  const title = value => ({ property: 'title', operator: 'startsWith', value })
  const group = (operator, filters) => ({ type: 'group', operator, filters })
  const filter = group('and', [
    title('A'), group('and', [title('B'), group('or', [title('C'), group('or', [title('D'), title('E')])])]),
  ])
  const view = buildinDatabaseView({ type: 'table', filter }, 1, [], {}, undefined, assert.fail)
  assert.equal(view.filterMode, 'all')
  assert.deepEqual(view.filters.map(rule => rule.value), ['A', 'B'])
  assert.deepEqual(view.filterGroups.map(item => [item.mode, item.rules.map(rule => rule.value)]), [['any', ['C', 'D', 'E']]])
  const invalid = { type: 'table', filter: group('and', [title('A'), group('or', [title('B'), group('and', [title('C'), title('D')])])]) }
  const warnings = []
  assert.equal(buildinDatabaseView(invalid, 1, [], {}, undefined, warning => warnings.push(warning)).filters, undefined)
  assert.equal(warnings.length, 1)
})

test('Buildin select membership filters keep any-of and none-of rules by option ID', () => {
  const key = id(10), a = id(21), b = id(22)
  const fields = [{ id: key, name: 'Status', kind: 'select', options: ['A', 'B', 'C'] }]
  const schema = { status: { id: key, type: 'select', select: { options: [{ id: a, name: 'A' }, { id: b, name: 'B' }] } } }
  const parse = operator => buildinDatabaseView({ type: 'table', filter: {
    type: 'filter', property: key, operator, value: a + ',' + b,
  } }, 1, fields, schema, undefined, assert.fail)
  assert.equal(parse('in').filterMode, 'any')
  assert.deepEqual(parse('in').filters.map(rule => [rule.operator, rule.value]), [['eq', 'A'], ['eq', 'B']])
  assert.deepEqual(parse('nin').filters.map(rule => [rule.operator, rule.value]), [['neq', 'A'], ['neq', 'B']])
})

test('Buildin normalizes both ends of a date range without changing the source clock or offset', async () => {
  const fields = [{ id: 'when', kind: 'date' }, { id: 'result', kind: 'rollup', importedRollup: true, rollupOperation: 'snapshot' }]
  const props = {
    when: { id: 'when', type: 'date', date: { start: '2026/04/04T10:00:00+03:00', end: '2026/04/04T12:00:00+03:00' } },
    result: { id: 'result', type: 'rollup', rollup: { type: 'date', date: { start: '2026/05/07T18:15:00-03:00' } } },
  }
  const cells = await buildinRecordCells(fields, props, mapId, assert.fail)
  assert.equal(cells.when, '2026-04-04T10:00:00+03:00|2026-04-04T12:00:00+03:00')
  assert.equal(cells.result, '2026-05-07T18:15:00-03:00')
})

test('date rollups display readable dates without changing the value used in filters', () => {
  const links = { id: 'links', kind: 'relation', targetDatabaseId: 'schedule' }
  const earliest = { id: 'earliest', kind: 'rollup', relationId: links.id, rollupOperation: 'earliest', rollupFieldId: 'when' }
  const target = { id: 'schedule', fields: [{ id: 'when', kind: 'date' }],
    rows: [row('date', { when: '2026-04-04T10:00:00+03:00|2026-04-05' })] }
  const context = { row: row('owner', { links: ['date'] }), fields: [links, earliest], databases: [target], pages: new Map([['date', page('date', 'Date')]]) }
  assert.equal(recordFieldValue(earliest, context), '2026-04-04T10:00:00+03:00|2026-04-05')
  assert.equal(fieldDisplayValue(earliest, context), '04.04.2026 10:00 – 05.04.2026')
})

test('Buildin multi-select filters retain membership by option IDs and relative dates remain relative', () => {
  const a = id(50), b = id(51)
  const fields = [{ id: 'tags', name: 'Tags', kind: 'multi-select', options: ['A', 'B', 'C'] },
    { id: 'meeting', name: 'Meeting', kind: 'date' }]
  const raw = { tags: { id: 'tags', type: 'multi_select', multi_select: { options: [{ id: a, name: 'A' }, { id: b, name: 'B' }] } } }
  function parse(property, operator, value) {
    return buildinDatabaseView({ type: 'table', filter: { type: 'filter', property, operator, value } }, 1, fields, raw, undefined, assert.fail)
  }
  function accepted(view, kind, value) {
    const plan = filterPlan(view.filters, view.filterGroups, () => kind, '2026-12-20')
    return matchesFilterPlan(plan, view.filterMode, rule => matchesFilter(rule, value, kind))
  }
  const include = parse('tags', 'in', a + ',' + b), exclude = parse('tags', 'nin', a + ',' + b)
  assert.equal(accepted(include, 'multi-select', ['A', 'C']), true)
  assert.equal(accepted(include, 'multi-select', ['C']), false)
  assert.equal(accepted(exclude, 'multi-select', ['A', 'C']), false)
  assert.equal(accepted(exclude, 'multi-select', ['C']), true)
  const recent = parse('meeting', 'eq', 'last_7_days')
  assert.equal(accepted(recent, 'date', '2026-12-14|2026-12-16'), true)
  assert.equal(accepted(recent, 'date', '2026-12-12'), false)
})

test('Buildin preserves supported board and gallery card sizes instead of using the default', () => {
  const convert = (type, size) => buildinDatabaseView({ type, config: { card_size: size } }, 1, [], {}, undefined, assert.fail)
  assert.equal(convert('gallery', 'small').galleryCardSize, 'small')
  assert.equal(convert('gallery', 'large').galleryCardSize, 'large')
  assert.equal(convert('board', 'small').boardCardSize, 'compact')
  assert.equal(convert('board', 'large').boardCardSize, 'wide')
  assert.equal(convert('table', 'large').boardCardSize, undefined)
  assert.equal(convert('board', 'unknown').boardCardSize, undefined)
})

test('legacy single links count as one record and do not display a trashed relation', () => {
  const relation = { id: 'to', kind: 'relation', targetDatabaseId: 'target' }
  const count = { id: 'count', kind: 'rollup', relationId: 'to', rollupOperation: 'count', importedRollup: true }
  const linked = page('record', 'Запись')
  const target = { id: 'target', fields: [], rows: [row(linked.id, {})] }
  const context = { row: row('source', { to: linked.id, count: 15 }), fields: [relation, count],
    databases: [target], pages: new Map([[linked.id, linked]]) }
  assert.deepEqual(fieldDisplayValue(relation, context), ['Запись'])
  assert.equal(recordFieldValue(count, context), 1)
  context.hiddenPageIds = new Set([linked.id])
  assert.deepEqual(fieldDisplayValue(relation, context), [])
  assert.equal(recordFieldValue(count, context), 0)
});

test('Buildin zoned date ranges keep the original wall time and add the correct offset', async () => {
  const fields = [{ id: 'when', kind: 'date' }, { id: 'other', kind: 'date' }, { id: 'fixed', kind: 'date' }]
  const warnings = []
  const result = await buildinRecordCells(fields, {
    when: { id: 'when', type: 'date', date: { start:'2026/03/28T09:00:10', end:'2026/03/30T09:00:20', time_zone:'Europe/Berlin' } },
    other: { id: 'other', type: 'date', date: { start:'2026-10-25T02:30:00', end:'2026-10-26', time_zone:'Europe/Berlin' } },
    fixed: { id: 'fixed', type: 'date', date: { start:'2026-03-29T02:30+03:00', end:'2026-03-29T02:30', time_zone:'Europe/Berlin' } },
  }, async id => id, warning => warnings.push(warning))
  assert.equal(result.when, '2026-03-28T09:00:10+01:00|2026-03-30T09:00:20+02:00')
  assert.equal(result.other, '2026-10-25T02:30:00|2026-10-26')
  assert.equal(result.fixed, '2026-03-29T02:30+03:00|2026-03-29T02:30')
  assert.equal(warnings.length, 2)
});

test('Buildin preserves explicitly ordered numeric select labels', async () => {
  const values = ['10', '2', '1', 'Следующий']
  const choices = values.map((name,index)=>({id:'opt-'+index,name,color:index===1?'orange':'blue'}))
  const options = {rank:{id:'rank',name:'Очередь',type:'select',select:{options:choices}}}
  const parsed = await buildinDatabaseFields(options, mapId, () => {})
  assert.deepEqual(parsed.fields[0].options,values)
  assert.equal(parsed.fields[0].optionColors['2'],'orange')
  const cells = await buildinRecordCells(parsed.fields,{rank:{id:'rank',type:'select',select:{id:'opt-0'}}},mapId,()=>{},undefined,undefined,parsed.optionNames)
  assert.equal(cells.rank,'10')
})

test('number sorting remains consistent when a legacy cell contains text', () => {
  const values = [-2, '-3', -10, 1.2, 1.1, 'old', undefined]
  assert.deepEqual([...values].sort((a, b) => compareCells(a, b, 'number', 'asc')),
    [-10, -2, 1.1, 1.2, '-3', 'old', undefined])
  assert.deepEqual([...values].sort((a, b) => compareCells(a, b, 'number', 'desc')),
    [1.2, 1.1, -2, -10, '-3', 'old', undefined])
})

test('shared branches of a rollup graph are evaluated once, with exact totals', () => {
  const depth=14, databases=[], pages=new Map()
  let leafReads=0
  for(let layer=0;layer<=depth;layer++){
    const fields=layer===depth?[{id:'value',name:'Value',kind:'number'}]:[
      {id:'next',name:'Related',kind:'relation',targetDatabaseId:'layer-'+(layer+1)},
      {id:'value',name:'Total',kind:'rollup',relationId:'next',rollupFieldId:'value',rollupOperation:'sum'},
    ]
    const rows=[0,1].map(n=>{
      const pageId='layer-'+layer+'-'+n
      pages.set(pageId,page(pageId,pageId))
      const cells=layer===depth?{get value(){leafReads++;return 1}}:{next:['layer-'+(layer+1)+'-0','layer-'+(layer+1)+'-1']}
      return row(pageId,cells)
    })
    databases.push({id:'layer-'+layer,name:'Layer '+layer,fields,rows})
  }
  const start=performance.now(), root=databases[0]
  assert.equal(recordFieldValue(root.fields[1],{row:root.rows[0],fields:root.fields,databases,pages,scope:'local'}),2**depth)
  console.log('rollup repeated leaf reads',leafReads,'ms',Math.round((performance.now()-start)*10)/10)
  assert.equal(leafReads,2)
})

test('deep same-record rollup chains are bounded just like cross-record chains', () => {
  const fields=[{id:'self',name:'Self',kind:'relation',targetDatabaseId:'db'}]
  for(let i=0;i<2000;i++)fields.push({id:'r'+i,name:'Rollup '+i,kind:'rollup',relationId:'self',rollupFieldId:'r'+(i+1),rollupOperation:'sum'})
  fields.push({id:'r2000',name:'Number',kind:'number'})
  const record=row('self-page',{self:['self-page'],r2000:1}), db={id:'db',name:'Self',fields,rows:[record]}
  assert.equal(recordFieldValue(fields[1],{row:record,fields,databases:[db],pages:new Map([['self-page',page('self-page','Self')]]),scope:'local'}),undefined)
})

test('cycle-dependent imported rollup snapshots do not leak across evaluation paths', () => {
  const fields=[{id:'next',name:'Next',kind:'relation',targetDatabaseId:'cycle'},
    {id:'total',name:'Total',kind:'rollup',importedRollup:true,relationId:'next',rollupFieldId:'total',rollupOperation:'sum'}]
  const rows=[row('a',{next:['b'],total:1}),row('b',{next:['a'],total:2}),row('root',{next:['a','b']})]
  const db={id:'cycle',name:'Cycle',fields,rows}
  const pages=new Map(rows.map(record=>[record.pageId,page(record.pageId,record.pageId)]))
  assert.equal(recordFieldValue(fields[1],{row:rows[2],fields,databases:[db],pages,scope:'local'}),3)
})

test('arithmetic keeps exact safe integers and normalizes decimal floating-point noise', () => {
  const number={id:'n',name:'Amount',kind:'number'}, formula={id:'f',name:'Formula',kind:'formula',expression:'[Amount] + 1'}
  const context={row:row('value',{n:1234567890123}),fields:[number,formula],databases:[],pages:new Map(),scope:'local'}
  assert.equal(recordFieldValue(formula,context),1234567890124)
  assert.equal(recordFieldValue({...formula,expression:'1234567890123.25 + 0.25'},context),1234567890123.5)
  assert.equal(recordFieldValue({...formula,expression:'0.1 + 0.2'},context),0.3)
  assert.equal(recordFieldValue({...formula,expression:'1 / 0'},context),undefined)
})

test('rollups do not expose Infinity on overflow and can still compute a finite average', () => {
  const relation={id:'next',name:'Related',kind:'relation',targetDatabaseId:'target'}, total={id:'total',name:'Total',kind:'rollup',relationId:'next',rollupFieldId:'n',rollupOperation:'sum'}
  const target={id:'target',name:'Target',fields:[{id:'n',name:'Number',kind:'number'}],rows:[row('a',{n:Number.MAX_VALUE}),row('b',{n:Number.MAX_VALUE})]}
  const context={row:row('root',{next:['a','b']}),fields:[relation,total],databases:[target],pages:new Map([['a',page('a','A')],['b',page('b','B')]]),scope:'local'}
  assert.equal(recordFieldValue(total,context),undefined)
  assert.equal(recordFieldValue({...total,rollupOperation:'average'},context),Number.MAX_VALUE)
})
