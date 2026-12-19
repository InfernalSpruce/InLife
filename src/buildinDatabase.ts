import { dateInputValue, OPTION_COLORS, partialBuildinRelationKey, type Cell, type Database, type Field, type FieldKind, type OptionColor, type RollupOperation } from './model'
import { buildinId, buildinPropertyKey, sameBuildinProperty } from './buildinIds'

type Dict = Record<string, unknown>
type MapId = (id: string) => Promise<string>
type Warn = (message: string) => void
type ReadRelation = (propertyId: string) => Promise<unknown[] | { partial: unknown[] } | undefined>

const object = (value: unknown): Dict => value && typeof value === 'object' && !Array.isArray(value) ? value as Dict : {}
const list = (value: unknown): unknown[] => Array.isArray(value) ? value : []
const text = (value: unknown): string => typeof value === 'string' ? value : ''
const richText = (value: unknown): string => text(value) || list(value).map(part => text(object(part).plain_text) ||
  text(object(object(part).text).content)).join('')
const personName = (value: unknown): string => text(object(value).name) || text(object(value).id) || text(value)
const safeHttp = (value: unknown) => {
  try {
    const url = new URL(text(value))
    if (['https:', 'http:'].includes(url.protocol) && !url.username && !url.password) return url.href
  } catch { /* Older exports may contain a private path instead. */ }
}
const fieldsByType: Record<string, FieldKind> = {
  rich_text: 'text', number: 'number', select: 'select', status: 'select', multi_select: 'multi-select',
  date: 'date', people: 'person', checkbox: 'checkbox', url: 'url', email: 'email', phone_number: 'phone',
  relation: 'relation', rollup: 'rollup', created_time: 'created-at', created_by: 'created-by',
  last_edited_time: 'edited-at', last_edited_by: 'edited-by', files: 'files', formula: 'text',
}
const operations: Record<string, RollupOperation> = {
  count: 'count', count_all: 'count', count_values: 'filled', count_not_empty: 'filled',
  sum: 'sum', average: 'average', min: 'min', max: 'max',
  earliest_date: 'earliest', latest_date: 'latest', show_original: 'values', show_unique: 'unique',
}
const numberFormats: Record<string, Field['numberFormat']> = {
  number: 'number', percent: 'percent', dollar: 'USD', euro: 'EUR', ruble: 'RUB',
}

export async function buildinDatabaseFields(properties: unknown, mapId: MapId, warn: Warn) {
  const schema = Object.entries(object(properties)).map(([key, raw]) => ({ key, value: object(raw) }))
  const title = schema.find(({ value }) => value.type === 'title')
  const seen = new Set<string>()
  const fields: Field[] = []
  for (const { key, value } of schema) {
    const sourceType = text(value.type)
    if (sourceType === 'title') continue
    const id = text(value.id) || key
    if (seen.has(id)) { warn('В схеме Buildin пропущено повторяющееся поле.'); continue }
    seen.add(id)
    const name = text(value.name) || key
    const kind = Object.hasOwn(fieldsByType, sourceType) ? fieldsByType[sourceType] : 'text'
    const config = object(value[sourceType])
    const options = Object.fromEntries(list(config.options).flatMap(raw => {
      const item = object(raw)
      const name = text(item.name)
      return name ? [[name, text(item.color)]] : []
    }))
    const field: Field = { id, name, kind }
    if (['select', 'multi-select'].includes(kind)) {
      field.options = Object.keys(options)
      field.optionColors = Object.fromEntries(Object.entries(options).flatMap(([name, color]) => color && Object.hasOwn(OPTION_COLORS, color)
        ? [[name, color as OptionColor]] : []))
    }
    if (kind === 'number' && Object.hasOwn(numberFormats, text(config.format))) field.numberFormat = numberFormats[text(config.format)]
    if (kind === 'relation') {
      const target = buildinId(config.database_id)
      if (target) field.targetDatabaseId = await mapId(target)
      if (text(config.synced_property_id)) warn('Двусторонние связи перенесены с обеих сторон, если обе базы выбраны. Последующие правки связей InLife не синхронизируются автоматически.')
    }
    if (kind === 'rollup') {
      field.relationId = text(config.relation_property_id) || undefined
      field.rollupFieldId = text(config.rollup_property_id) || undefined
      const operation = text(config.function)
      field.rollupOperation = Object.hasOwn(operations, operation) ? operations[operation] : 'snapshot'
      field.importedRollup = true
      if (field.rollupOperation === 'snapshot') warn('Неподдерживаемые функции сводки сохранены как результат из Buildin, без пересчёта.')
    }
    if (sourceType === 'formula') warn('Формулы Buildin перенесены как значения, без выполнения исходного выражения.')
    fields.push(field)
  }
  for (const field of fields) if (field.kind === 'rollup' && field.relationId) {
    field.relationId = fields.find(item => item.kind === 'relation' && sameBuildinProperty(item.id, field.relationId))?.id ?? field.relationId
  }
  return { fields, titleFieldName: title && (text(title.value.name) || title.key), titleFieldId: title && (text(title.value.id) || title.key) }
}

function dateValue(value: unknown) {
  const start = text(object(value).start) || text(value)
  const end = text(object(value).end)
  return dateInputValue(start) ? dateInputValue(end) ? start + '|' + end : start : undefined
}

function calculatedValue(value: unknown): Cell | undefined {
  if (typeof value === 'number' || typeof value === 'string' || typeof value === 'boolean') return value
  if (Array.isArray(value)) return value.flatMap(item => {
    const result = calculatedValue(item)
    return Array.isArray(result) ? result : result === undefined ? [] : [String(result)]
  })
  const raw = object(value)
  const kind = text(raw.type)
  if (kind === 'date') return dateValue(raw.date)
  if (kind === 'title' || kind === 'rich_text') return richText(raw[kind])
  if (kind === 'text') return text(raw.plain_text) || text(object(raw.text).content) || text(raw.text)
  if (kind && Object.hasOwn(raw, kind)) return calculatedValue(raw[kind])
  return text(raw.plain_text) || text(raw.name) || undefined
}

export async function buildinRecordCells(fields: Field[], properties: unknown, mapId: MapId, warn: Warn, readRelation?: ReadRelation, recordUrl?: string) {
  const source = object(properties)
  const byId = new Map(Object.entries(source).map(([key, raw]) => {
    const value = object(raw)
    return [buildinPropertyKey(text(value.id) || key), value]
  }))
  const result = Object.create(null) as Record<string, Cell>
  for (const field of fields) {
    const value = byId.get(buildinPropertyKey(field.id)) ?? object(source[field.name])
    const type = text(value.type)
    const cell = value[type]
    let converted: Cell | undefined
    if (field.kind === 'relation') {
      const embedded = Array.isArray(cell) ? cell : object(cell).results
      let refs = list(embedded)
      let partial = !Array.isArray(embedded)
      if (value.has_more === true || object(cell).has_more === true) {
        const all = await readRelation?.(field.id)
        partial = !Array.isArray(all)
        if (Array.isArray(all)) refs = all
        else if (all) refs = [...refs, ...all.partial]
      }
      const ids = refs.flatMap(ref => {
        const item = object(ref)
        const related = object(item.relation)
        const id = buildinId(related.id ?? related.page_id ?? item.page_id ?? (item.type === 'relation' ? undefined : item.id) ?? ref)
        return id ? [id] : []
      })
      partial ||= ids.length !== refs.length
      if (partial) warn('Buildin вернул неполную связь. Для неё сводки используют исходный результат, если он доступен.')
      converted = await Promise.all([...new Set(ids)].map(mapId))
      if (partial) result[partialBuildinRelationKey(field.id)] = JSON.stringify(converted)
    } else if (field.kind === 'date') converted = dateValue(cell)
    else if (field.kind === 'select' || field.kind === 'multi-select') {
      const names = (Array.isArray(cell) ? cell : [cell]).map(entry => text(object(entry).name) || text(entry)).filter(Boolean)
      converted = field.kind === 'select' ? names[0] : names
    } else if (field.kind === 'files') {
      converted = list(cell).flatMap(item => {
        const file = object(item)
        const source = safeHttp(object(file.external).url)
        const name = text(file.name) || 'Файл Buildin'
        if (!source) {
          warn('Закрытые файлы в полях баз не скачаны. Если известен адрес записи Buildin, сохранена ссылка на неё.')
          return recordUrl ? [JSON.stringify({ name, source: recordUrl, referenceOnly: true })] : []
        }
        return [JSON.stringify({ name, source })]
      })
    } else if (type === 'formula' || type === 'rollup') {
      const computed = calculatedValue(cell)
      converted = field.kind === 'text' && Array.isArray(computed) ? computed.join(', ') : computed
    } else if (type === 'people') converted = list(cell).map(personName).filter(Boolean).join(', ')
    else if (type === 'created_by' || type === 'last_edited_by') converted = personName(cell) || undefined
    else if (typeof cell === 'boolean' || typeof cell === 'number') converted = cell
    else if (cell != null) converted = richText(cell) || undefined
    if (converted !== undefined) result[field.id] = converted
  }
  return result
}

export function checkBuildinDatabaseLinks(databases: Database[], warn: Warn) {
  const byId = new Map(databases.map(database => [database.id, database]))
  for (const database of databases) {
    const importedRows = new Set(database.rows.map(row => row.pageId))
    for (const relation of database.fields.filter(field => field.kind === 'relation')) {
      const target = relation.targetDatabaseId ? byId.get(relation.targetDatabaseId) : undefined
      if (!target) {
        warn('Некоторые связанные базы не включены в перенос. Их ссылки сохранены и станут доступными после импорта недостающих баз.')
        continue
      }
      const targetPages = target === database ? importedRows : new Set(target.rows.map(row => row.pageId))
      if (database.rows.some(row => {
        const ids = row.cells[relation.id]
        return Array.isArray(ids) && ids.some(id => !targetPages.has(id))
      })) warn('Часть записей связанной базы недоступна или не включена в перенос. Сводки оставлены на исходном значении, если оно доступно.')
    }
  }
}
