import { dateCellText, partialBuildinRelationKey, relationPageIds, titleOf, type Cell, type Database, type Field, type Page, type Row } from './model'

import { sameBuildinProperty } from './buildinIds'

export type FieldContext = { row: Row; page?: Page; fields: Field[]; databases: Database[]; pages: Map<string, Page>; hiddenPageIds?: ReadonlySet<string>; scope: string; open?: () => void; allowImportedSnapshot?: boolean }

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
  if (index !== tokens.length || !Number.isFinite(result)) return undefined
  if (Number.isSafeInteger(result)) return result
  const rounded = Number(result.toPrecision(15))
  return Number.isFinite(rounded) ? rounded : result
}

export function visibleRelationPage(context: FieldContext, id: string) {
  const page = context.pages.get(id)
  return !page?.trashed && !context.hiddenPageIds?.has(id) ? page : undefined
}

const unresolvedRollup = Symbol()

type FieldValue = Cell | typeof unresolvedRollup | undefined
type RollupEvaluation = { stack: Map<Row, Set<Field>>; memo: Map<Row, Map<Field, FieldValue>>; cutoff: number }

export function recordFieldValue(field: Field, context: FieldContext): Cell | undefined {
  const evaluation: RollupEvaluation | undefined = field.kind === 'rollup' ? { stack: new Map(), memo: new Map(), cutoff: 0 } : undefined
  const value = readFieldValue(field, context, evaluation)
  return value === unresolvedRollup ? undefined : value
}

function readFieldValue(field: Field, context: FieldContext, evaluation?: RollupEvaluation, depth = 0): FieldValue {
  if (!evaluation) return calculateFieldValue(field, context, undefined, depth)
  const cached = evaluation.memo.get(context.row)
  if (cached?.has(field)) return cached.get(field)
  const cutoff = evaluation.cutoff
  const value = calculateFieldValue(field, context, evaluation, depth)
  // A cycle or depth fallback can depend on the current path; never memoize it or its parents.
  if (evaluation.cutoff === cutoff) {
    const values = evaluation.memo.get(context.row) ?? new Map<Field, FieldValue>()
    values.set(field, value)
    evaluation.memo.set(context.row, values)
  }
  return value
}

function calculateFieldValue(field: Field, context: FieldContext, evaluation: RollupEvaluation | undefined, depth: number): FieldValue {
  const { row, page, fields, databases } = context
  switch (field.kind) {
    case 'id': return row.id
    case 'created-at': return page?.createdAt ?? row.cells[field.id]
    case 'created-by': return page?.createdBy ?? row.cells[field.id]
    case 'edited-at': return page?.editedAt ?? row.cells[field.id]
    case 'edited-by': return page?.editedBy ?? row.cells[field.id]
    case 'formula': return arithmetic(field.expression ?? '', context)
    case 'rollup': {
      const operation = field.rollupOperation ?? (field.rollupFieldId ? 'sum' : 'count')
      const propertyMatches = (id: string, expected?: string) =>
        id === expected || field.importedRollup && sameBuildinProperty(id, expected)
      const relation = fields.find(item => item.kind === 'relation' && propertyMatches(item.id, field.relationId))
      const relationValue = relation && row.cells[relation.id]
      const isHidden = (id: string) => context.hiddenPageIds?.has(id) || context.pages.get(id)?.trashed
      const snapshot = field.importedRollup && context.allowImportedSnapshot !== false &&
        !relationPageIds(relationValue).some(isHidden)
        ? row.cells[field.id] : undefined
      const unresolved = snapshot ?? unresolvedRollup
      if (operation === 'snapshot' || !evaluation) return unresolved
      const { stack } = evaluation
      if (stack.get(row)?.has(field) || stack.size >= 32 || depth >= 128) {
        evaluation.cutoff++
        return unresolved
      }
      const target = databases.find(item => item.id === relation?.targetDatabaseId)
      if (!relation || !target) return unresolved
      const partial = row.cells[partialBuildinRelationKey(relation.id)]
      if (typeof partial === 'string' && partial === JSON.stringify(relationValue)) return unresolved
      const targetField = target.fields.find(item => propertyMatches(item.id, field.rollupFieldId))
      const titleField = field.rollupFieldId === 'title' || (!!target.sourceTitleFieldId && propertyMatches(target.sourceTitleFieldId, field.rollupFieldId))
      if (operation !== 'count' && !targetField && !titleField) return unresolved
      const ids = new Set(relationPageIds(relationValue))
      const index = rowsByPage(target.rows)
      const values: Cell[] = []
      let count = 0
      const active = stack.get(row) ?? new Set<Field>()
      active.add(field)
      stack.set(row, active)
      try {
        for (const id of ids) {
          const linked = context.pages.get(id)
          const targetRows = index.get(id)
          if (isHidden(id)) continue
          if (!linked || !targetRows?.length) {
            if (field.importedRollup) return unresolved
            continue
          }
          count += targetRows.length
          if (operation === 'count') continue
          for (const targetRow of targetRows) {
            const value = targetField ? readFieldValue(targetField, { ...context, row: targetRow, page: linked, fields: target.fields }, evaluation, depth + 1) : linked.title
            if (value === unresolvedRollup) return unresolved
            if (value !== undefined && value !== '' && (!Array.isArray(value) || value.length)) values.push(value)
          }
        }
      } finally {
        active.delete(field)
        if (!active.size) stack.delete(row)
      }
      if (operation === 'count') return count
      if (operation === 'filled') return values.length
      if (operation === 'values' || operation === 'unique') {
        const raw = values.flatMap(value => Array.isArray(value) ? value : [String(value)])
        const labels = operation === 'unique' ? [...new Set(raw)] : raw
        if (targetField?.kind === 'files') return labels.map(value => decodeFile(value).name)
        if (targetField?.kind === 'relation') return labels.flatMap(id => {
          const linked = context.pages.get(id)
          return linked && !isHidden(id) ? [titleOf(linked)] : []
        })
        return labels
      }
      if (operation === 'earliest' || operation === 'latest') {
        if (!values.length) return undefined
        const dates = values.flatMap(value => typeof value === 'string' && Number.isFinite(Date.parse(value.split('|')[0]))
          ? [{ value, time: Date.parse(value.split('|')[0]) }] : [])
        return dates.reduce<typeof dates[number] | undefined>((best, date) =>
          !best || (operation === 'earliest' ? date.time < best.time : date.time > best.time) ? date : best, undefined)?.value ?? unresolved
      }
      let total = 0, numberCount = 0, min = Infinity, max = -Infinity
      for (const value of values) if (typeof value === 'number' && Number.isFinite(value)) {
        total += value; numberCount++; min = Math.min(min, value); max = Math.max(max, value)
      }
      if (operation === 'sum') return (numberCount || !values.length) && Number.isFinite(total) ? total : unresolved
      if (!numberCount) return values.length ? unresolved : undefined
      if (operation === 'average') {
        const average = Number.isFinite(total) ? total / numberCount : values.reduce<number>((sum, value) =>
          sum + (typeof value === 'number' && Number.isFinite(value) ? value / numberCount : 0), 0)
        return Number.isFinite(average) ? average : unresolved
      }
      return operation === 'min' ? min : max
    }
    default: return row.cells[field.id]
  }
}

export function fieldDisplayValue(field: Field, context: FieldContext) {
  const value = recordFieldValue(field, context)
  if (typeof value === 'string' && field.kind === 'rollup' && (field.rollupOperation === 'earliest' || field.rollupOperation === 'latest')) {
    return dateCellText(value, field.showTime, field.dateFormat) || value
  }
  if (field.kind === 'relation') return [...new Set(relationPageIds(value))].flatMap(id => {
    const page = visibleRelationPage(context, id)
    return page ? [titleOf(page)] : []
  })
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
    if (typeof file.name === 'string' && typeof file.source === 'string') {
      return { name: file.name, source: file.source, referenceOnly: file.referenceOnly === true } as { name: string; source: string; referenceOnly?: boolean }
    }
  } catch { /* Older imports store a URL without metadata. */ }
  return { name: value, source: value }
}
