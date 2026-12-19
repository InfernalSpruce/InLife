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
  input: { schema: './src/buildinDatabase.ts', views: './src/buildinDatabaseView.ts', values: './src/fieldValues.ts' },
  platform: 'node',
})
await bundled.write({ dir: directory, format: 'esm', entryFileNames: '[name].mjs', chunkFileNames: '[name]-[hash].mjs' })
await bundled.close()
const { buildinDatabaseFields, buildinRecordCells, checkBuildinDatabaseLinks } = await import(pathToFileURL(join(directory, 'schema.mjs')))
const { buildinDatabaseView } = await import(pathToFileURL(join(directory, 'views.mjs')))
const { recordFieldValue } = await import(pathToFileURL(join(directory, 'values.mjs')))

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
