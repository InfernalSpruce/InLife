import { OPTION_COLORS, partialBuildinRelationKey, type Cell, type Database, type Field, type FieldKind, type OptionColor, type RollupOperation } from './model'
import { buildinId, buildinPropertyKey, sameBuildinProperty } from './buildinIds'
import { buildinDateValue } from './buildinDates'
import { buildinAttachmentName } from './buildinAttachments'

type Dict = Record<string, unknown>
type MapId = (id: string) => Promise<string>
type Warn = (message: string) => void
type CaptureFile = (asset: { propertyId: string; index: number; key: string; name: string; original: string; size: unknown }) => boolean
type ReadProperty = (propertyId: string, kind: 'relation' | 'people' | 'files') => Promise<unknown[] | { partial: unknown[] } | undefined>

const object = (value: unknown): Dict => value && typeof value === 'object' && !Array.isArray(value) ? value as Dict : {}
const list = (value: unknown): unknown[] => Array.isArray(value) ? value : []
const text = (value: unknown): string => typeof value === 'string' ? value : ''
const richText = (value: unknown): string => text(value) || list(value).map(part => text(object(part).plain_text) ||
  text(object(object(part).text).content)).join('')
const personName = (value: unknown): string => text(object(value).name) || text(object(value).id) || text(value)
const safeHttp = (value: unknown) => {
  if (typeof value !== 'string' || !value) return
  try {
    const url = new URL(value)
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
  const optionNames = new Map<string, Map<string, string>>()
  for (const { key, value } of schema) {
    const sourceType = text(value.type)
    if (sourceType === 'title') continue
    const id = text(value.id) || key
    const identity = buildinPropertyKey(id)
    if (seen.has(identity)) { warn('В схеме Buildin пропущено повторяющееся поле.'); continue }
    seen.add(identity)
    const name = text(value.name) || key
    const kind = Object.hasOwn(fieldsByType, sourceType) ? fieldsByType[sourceType] : 'text'
    const config = object(value[sourceType])
    const sourceOptions = list(config.options).map(object)
    const options = new Map<string, string>(sourceOptions.flatMap(item => {
      const name = text(item.name)
      return name ? [[name, text(item.color)]] : []
    }))
    const field: Field = { id, name, kind }
    if (['select', 'multi-select'].includes(kind)) {
      field.options = [...options.keys()]
      optionNames.set(id, new Map(sourceOptions.flatMap(option => typeof option.id === 'string' && typeof option.name === 'string'
        ? [[buildinPropertyKey(option.id), option.name]] : [])))
      field.optionColors = Object.fromEntries([...options.entries()].flatMap(([name, color]) => color && Object.hasOwn(OPTION_COLORS, color)
        ? [[name, color as OptionColor]] : []))
    }
    if (kind === 'number' && Object.hasOwn(numberFormats, text(config.format))) field.numberFormat = numberFormats[text(config.format)]
    if (kind === 'relation') {
      const target = buildinId(config.database_id)
      if (target) field.targetDatabaseId = await mapId(target)
      if (target && text(config.synced_property_id)) field.pairedRelationId = text(config.synced_property_id)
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
  return { fields, optionNames, titleFieldName: title && (text(title.value.name) || title.key), titleFieldId: title && (text(title.value.id) || title.key) }
}

function calculatedValue(value: unknown, warn?: Warn): Cell | undefined {
  if (typeof value === 'number' || typeof value === 'string' || typeof value === 'boolean') return value
  if (Array.isArray(value)) return value.flatMap(item => {
    const result = calculatedValue(item, warn)
    return Array.isArray(result) ? result : result === undefined ? [] : [String(result)]
  })
  const raw = object(value)
  const kind = text(raw.type)
  if (kind === 'date') return buildinDateValue(raw.date, warn)
  if (kind === 'title' || kind === 'rich_text') return richText(raw[kind])
  if (kind === 'text') return text(raw.plain_text) || text(object(raw.text).content) || text(raw.text)
  if (kind && Object.hasOwn(raw, kind)) return calculatedValue(raw[kind], warn)
  return text(raw.plain_text) || text(raw.name) || undefined
}

export async function buildinRecordCells(fields: Field[], properties: unknown, mapId: MapId, warn: Warn, readProperty?: ReadProperty, recordUrl?: string,
  optionNames?: ReadonlyMap<string, ReadonlyMap<string, string>>, captureFile?: CaptureFile) {
  const source = object(properties)
  const byId = new Map(Object.entries(source).map(([key, raw]) => {
    const value = object(raw)
    return [buildinPropertyKey(text(value.id) || key), value]
  }))
  const result = Object.create(null) as Record<string, Cell>
  async function propertyList(kind: 'relation' | 'people' | 'files', id: string, value: Dict, cell: unknown) {
    const embedded = Array.isArray(cell) ? cell : object(cell).results
    const known = list(embedded)
    if (value.has_more !== true && object(cell).has_more !== true) {
      return { values: known, known, incomplete: !Array.isArray(embedded) }
    }
    const all = await readProperty?.(id, kind)
    return Array.isArray(all) ? { values: all, known, incomplete: false }
      : { values: [...known, ...(all?.partial ?? [])], known, incomplete: true }
  }
  for (const field of fields) {
    const named = object(source[field.name])
    const value = byId.get(buildinPropertyKey(field.id)) ?? (text(named.id) ? {} : named)
    const type = text(value.type)
    const cell = value[type]
    let converted: Cell | undefined
    if (field.kind === 'relation') {
      const { values: refs, incomplete } = await propertyList('relation', field.id, value, cell)
      const ids = refs.flatMap(ref => {
        const item = object(ref)
        const related = object(item.relation)
        const id = buildinId(related.id ?? related.page_id ?? item.page_id ?? (item.type === 'relation' ? undefined : item.id) ?? ref)
        return id ? [id] : []
      })
      const partial = incomplete || ids.length !== refs.length
      if (partial) warn('Buildin вернул неполную связь. Для неё сводки используют исходный результат, если он доступен.')
      converted = await Promise.all([...new Set(ids)].map(mapId))
      if (partial) result[partialBuildinRelationKey(field.id)] = JSON.stringify(converted)
    } else if (field.kind === 'date') converted = buildinDateValue(cell, warn)
    else if (field.kind === 'select' || field.kind === 'multi-select') {
      const known = optionNames?.get(field.id)
      const names = [...new Set((Array.isArray(cell) ? cell : [cell]).map(entry => {
        const option = object(entry)
        return known?.get(buildinPropertyKey(text(option.id))) || text(option.name) || text(entry)
      }).filter(Boolean))]
      converted = field.kind === 'select' ? names[0] : names
    } else if (field.kind === 'files') {
      const { values, incomplete } = await propertyList('files', field.id, value, cell)
      if (incomplete && (value.has_more === true || object(cell).has_more === true))
        warn('Buildin вернул неполный список файлов. Сохранены доступные вложения.')
      const seen = new Set<string>()
      const savedFiles: string[] = []
      for (const item of values) {
        const file = object(item)
        const source = safeHttp(object(file.external).url)
        const recordFile = object(file.file)
        const key = text(recordFile.oss_name)
        const name = text(file.name) || text(recordFile.name) || buildinAttachmentName(key) || 'Файл Buildin'
        const identity = key || (source ? source + '|' + name : text(file.id))
        if (incomplete && identity) {
          if (seen.has(identity)) continue
          seen.add(identity)
        }
        if (!source) {
          const original = recordUrl ? JSON.stringify({ name, source: recordUrl, referenceOnly: true }) : undefined
          const captured = original && file.type === 'file' && key && captureFile?.({ propertyId: field.id,
            index: savedFiles.length, key, name, original, size: recordFile.size ?? file.size })
          if (!captured) warn('Закрытые файлы в полях баз не скачаны: сохранены ссылки на записи Buildin.')
          if (original) savedFiles.push(original)
        } else savedFiles.push(JSON.stringify({ name, source }))
      }
      converted = savedFiles
    } else if (type === 'formula' || type === 'rollup') {
      const computed = calculatedValue(cell, warn)
      converted = field.kind === 'text' && Array.isArray(computed) ? computed.join(', ') : computed
    } else if (type === 'people') {
      const { values, known, incomplete } = await propertyList('people', field.id, value, cell)
      const names = new Map(known.flatMap(person => {
        const entry = object(person)
        return typeof entry.id === 'string' && typeof entry.name === 'string' ? [[entry.id, entry.name]] : []
      }))
      const byId = new Map<string, string>()
      for (const person of values) {
        const entry = object(person)
        const id = text(entry.id)
        const name = text(entry.name) || names.get(id) || personName(person)
        if (name && (!byId.has(id || name) || text(entry.name))) byId.set(id || name, name)
      }
      if (incomplete && (value.has_more === true || object(cell).has_more === true)) warn('Buildin вернул неполный список людей. Сохранены доступные имена.')
      converted = [...byId.values()].join(', ')
    }
    else if (type === 'created_by' || type === 'last_edited_by') converted = personName(cell) || undefined
    else if (typeof cell === 'boolean' || typeof cell === 'number') converted = cell
    else if (cell != null) converted = richText(cell) || undefined
    if (converted !== undefined) result[field.id] = converted
  }
  return result
}

export function checkBuildinDatabaseLinks(databases: Database[], warn: Warn) {
  const rowsByDatabase = new Map<string, Set<string>>()
  const byId = new Map(databases.map(database => [database.id, database]))
  for (const database of databases) {
    for (const relation of database.fields.filter(field => field.kind === 'relation')) {
      const target = relation.targetDatabaseId ? byId.get(relation.targetDatabaseId) : undefined
      if (!target) {
        warn('Некоторые связанные базы не включены в перенос. Их ссылки сохранены и станут доступными после импорта недостающих баз.')
        continue
      }
      let targetPages = rowsByDatabase.get(target.id)
      if (!targetPages) {
        targetPages = new Set(target.rows.map(row => row.pageId))
        rowsByDatabase.set(target.id, targetPages)
      }
      if (database.rows.some(row => {
        const ids = row.cells[relation.id]
        return Array.isArray(ids) && ids.some(id => !targetPages.has(id))
      })) warn('Часть записей связанной базы недоступна или не включена в перенос. Сводки оставлены на исходном значении, если оно доступно.')
    }
  }
}
