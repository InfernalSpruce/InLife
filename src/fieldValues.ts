import { titleOf, type Cell, type Database, type Field, type Page, type Row } from './model'

export type FieldContext = { row: Row; page?: Page; fields: Field[]; databases: Database[]; pages: Map<string, Page>; scope: string; open?: () => void }

const rowIndexes = new WeakMap<Row[], Map<string, Row[]>>()
const recordDate = new Intl.DateTimeFormat('ru-RU', { dateStyle: 'short', timeStyle: 'short' })
const recordDay = new Intl.DateTimeFormat('ru-RU', { dateStyle: 'short' })

const numberFormats = new Map<string, Intl.NumberFormat>()
export function formattedNumber(value: Cell | undefined, field: Field) {
  if (typeof value !== 'number' || !Number.isFinite(value) || (!field.numberFormat && field.decimals === undefined)) return String(value ?? '')
  const format = field.numberFormat ?? 'number'
  const decimals = typeof field.decimals === 'number' && field.decimals >= 0 && field.decimals <= 8 ? Math.trunc(field.decimals) : undefined
  const key = format + '/' + decimals
  let formatter = numberFormats.get(key)
  if (!formatter) {
    const options: Intl.NumberFormatOptions = { minimumFractionDigits: decimals, maximumFractionDigits: decimals }
    if (format === 'percent') options.style = 'percent'
    if (['RUB', 'USD', 'EUR'].includes(format)) Object.assign(options, { style: 'currency', currency: format })
    formatter = new Intl.NumberFormat('ru-RU', options)
    numberFormats.set(key, formatter)
  }
  return formatter.format(format === 'percent' ? value / 100 : value)
}

function rowsByPage(rows: Row[]) {
  let index = rowIndexes.get(rows)
  if (index) return index
  index = new Map()
  for (const row of rows) {
    const group = index.get(row.pageId)
    if (group) group.push(row)
    else index.set(row.pageId, [row])
  }
  rowIndexes.set(rows, index)
  return index
}

export const computedKinds = new Set<Field['kind']>(['formula', 'rollup', 'id', 'created-at', 'created-by', 'edited-at', 'edited-by'])

function arithmetic(expression: string, context: FieldContext) {
  if (!expression.trim() || expression.length > 2000) return
  const tokens = expression.match(/\[[^\]]+\]|\d+(?:\.\d+)?|[()+*/-]|[^\s]/g) ?? []
  let index = 0
  function atom(): number {
    const token = tokens[index++]
    if (token === '-') return -atom()
    if (token === '(') {
      const result = sum()
      if (tokens[index++] !== ')') return NaN
      return result
    }
    if (token?.startsWith('[')) {
      const name = token.slice(1, -1).trim()
      const field = context.fields.find(field => field.kind === 'number' && field.name === name)
      const value = field && context.row.cells[field.id]
      return typeof value === 'number' ? value : NaN
    }
    return /^\d+(\.\d+)?$/.test(token ?? '') ? Number(token) : NaN
  }
  function product() {
    let n = atom()
    while (tokens[index] === '*' || tokens[index] === '/') {
      const operator = tokens[index++]
      const value = atom()
      n = operator === '*' ? n * value : n / value
    }
    return n
  }
  function sum() {
    let n = product()
    while (tokens[index] === '+' || tokens[index] === '-') {
      const operator = tokens[index++]
      const value = product()
      n = operator === '+' ? n + value : n - value
    }
    return n
  }
  const result = sum()
  return index === tokens.length && Number.isFinite(result) ? Number(result.toPrecision(12)) : undefined
}

export function recordFieldValue(field: Field, context: FieldContext): Cell | undefined {
  const { row, page, fields, databases } = context
  switch (field.kind) {
    case 'id': return row.id
    case 'created-at': return page?.createdAt ?? row.cells[field.id]
    case 'created-by': return page?.createdBy
    case 'edited-at': return page?.editedAt ?? row.cells[field.id]
    case 'edited-by': return page?.editedBy
    case 'formula': return arithmetic(field.expression ?? '', context)
    case 'rollup': {
      const relation = fields.find(item => item.id === field.relationId && item.kind === 'relation')
      const target = databases.find(item => item.id === relation?.targetDatabaseId)
      if (!relation || !target) return
      const value = row.cells[relation.id]
      const ids = new Set(Array.isArray(value) ? value : [])
      if (!ids.size) return 0
      const index = rowsByPage(target.rows)
      let total = 0
      for (const id of ids) {
        if (!context.pages.has(id)) continue
        for (const row of index.get(id) ?? []) {
          const value = field.rollupFieldId ? row.cells[field.rollupFieldId] : 1
          if (typeof value === 'number') total += value
        }
      }
      return total
    }
    default: return row.cells[field.id]
  }
}

export function fieldDisplayValue(field: Field, context: FieldContext) {
  const value = recordFieldValue(field, context)
  if (field.kind === 'relation' && Array.isArray(value)) return value.filter(id => context.pages.has(id)).map(id => titleOf(context.pages.get(id)))
  if (field.kind === 'files' && Array.isArray(value)) return value.map(value => decodeFile(value).name)
  if ((field.kind === 'created-at' || field.kind === 'edited-at') && typeof value === 'string') {
    const date = new Date(value)
    if (!Number.isFinite(date.getTime())) return value
    if (field.dateFormat === 'iso') {
      const day = new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString()
      return day.slice(0, 10) + (field.showTime === false ? '' : ' ' + day.slice(11, 16))
    }
    return (field.showTime === false ? recordDay : recordDate).format(date)
  }
  return value
}

export function decodeFile(value: string) {
  try {
    const file = JSON.parse(value)
    if (typeof file.name === 'string' && typeof file.source === 'string') return { name: file.name, source: file.source } as { name: string; source: string }
  } catch { /* Older imports store a URL without metadata. */ }
  return { name: value, source: value }
}
