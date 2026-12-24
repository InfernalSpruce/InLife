import { isDatePeriod, localDateKey, periodBounds } from './calendarDates'
import { dateEndValue, dateInputValue, type Cell, type FilterGroup, type FilterMode, type FilterOperator, type Field, type FilterRule, type FieldKind, type SortRule, type TableView } from './model'

const collator = new Intl.Collator('ru', { numeric: true, sensitivity: 'base' })
const textEquality = new Intl.Collator('ru', { sensitivity: 'base' })
const emptiness = ['empty', 'not-empty'] as const
const ordered = ['eq', 'neq', 'gt', 'gte', 'lt', 'lte', ...emptiness] as const
const numericKinds = new Set<FieldKind>(['number', 'formula', 'rollup'])
const dateKinds = new Set<FieldKind>(['date', 'created-at', 'edited-at'])

export function ruleFieldKind(field?: Field): FieldKind | undefined {
  if (field?.kind !== 'rollup') return field?.kind
  switch (field.rollupOperation) {
    case 'earliest': case 'latest': return 'date'
    case 'values': case 'unique': return 'text'
    case 'snapshot': return 'rollup'
    default: return 'number'
  }
}

export function operatorsFor(kind: FieldKind): readonly FilterOperator[] {
  if (kind === 'checkbox') return ['eq', 'neq']
  if (dateKinds.has(kind)) return [...ordered, 'relative-date']
  if (numericKinds.has(kind)) return ordered
  if (kind === 'select') return ['eq', 'neq', ...emptiness]
  if (kind === 'multi-select') return ['contains', 'not-contains', 'eq', 'neq', ...emptiness]
  return ['contains', 'not-contains', 'starts', 'ends', 'eq', 'neq', ...emptiness]
}

export function filterRules(view: TableView) {
  return view.filters ?? (view.filter ? [{ ...view.filter, id: 'legacy', operator: 'default' as const }] : [])
}

export function sortRules(view: TableView) {
  return view.sorts ?? (view.sort ? [{ ...view.sort, id: 'legacy' }] : [])
}

export function resolvedOperator(rule: FilterRule, kind: FieldKind) {
  const choices = operatorsFor(kind)
  if (rule.operator === 'default') return choices[0]
  return choices.includes(rule.operator) ? rule.operator : undefined
}

export function isEmptyCell(value?: Cell) {
  return value == null || (typeof value === 'string' && !value.trim()) ||
    (Array.isArray(value) && !value.length) || (typeof value === 'number' && !Number.isFinite(value))
}

type PlannedRule = FilterRule & { period?: [string, string] }

export function filterPlan(rules: FilterRule[], groups: FilterGroup[], kindOf: (id: string) => FieldKind | undefined, today: string) {
  const active = (rule: FilterRule): PlannedRule[] => {
    const kind = kindOf(rule.fieldId)
    if (!kind) return []
    const operator = resolvedOperator(rule, kind)
    if (!operator) return []
    if (operator === 'empty' || operator === 'not-empty') return [rule]
    if (operator === 'relative-date') return isDatePeriod(rule.value) ? [{ ...rule, period: periodBounds(rule.value, today) }] : []
    if (!rule.value.trim()) return []
    if (kind === 'checkbox') return rule.value === 'true' || rule.value === 'false' ? [rule] : []
    if (dateKinds.has(kind)) return dateInputValue(rule.value) ? [rule] : []
    return !numericKinds.has(kind) || Number.isFinite(Number(rule.value)) ? [rule] : []
  }
  return {
    rules: rules.flatMap(active),
    groups: groups.flatMap(group => {
      const rules = group.rules.flatMap(active)
      return rules.length ? [{ ...group, rules }] : []
    }),
  }
}

export function matchesFilterPlan(plan: ReturnType<typeof filterPlan>, mode: FilterMode | undefined, matches: (rule: PlannedRule) => boolean) {
  if (!plan.rules.length && !plan.groups.length) return true
  const groupMatches = (group: (typeof plan.groups)[number]) => group.mode === 'any' ? group.rules.some(matches) : group.rules.every(matches)
  return mode === 'any' ? plan.rules.some(matches) || plan.groups.some(groupMatches)
    : plan.rules.every(matches) && plan.groups.every(groupMatches)
}

export function matchesFilter(rule: PlannedRule, value: Cell | undefined, kind: FieldKind) {
  const operation = resolvedOperator(rule, kind)
  const absoluteTime = (kind === 'created-at' || kind === 'edited-at') && typeof value === 'string' && value.includes('T')
    ? new Date(value) : undefined
  const day = absoluteTime && Number.isFinite(absoluteTime.getTime()) ? localDateKey(absoluteTime)
    : dateKinds.has(kind) ? dateInputValue(value) : undefined
  const empty = isEmptyCell(value) || day === ''
  if (operation === 'empty' || operation === 'not-empty') return operation === 'empty' ? empty : !empty
  if (operation === 'relative-date') {
    if (!day || !rule.period) return false
    const finish = kind === 'date' ? dateEndValue(value) : ''
    return day <= rule.period[1] && (finish > day ? finish : day) >= rule.period[0]
  }
  const input = rule.value
  let comparison: number
  if (kind === 'checkbox') comparison = Number(value === true) - Number(input === 'true')
  else if (empty) return operation === 'neq' || operation === 'not-contains'
  else if (day) comparison = day.localeCompare(dateInputValue(input))
  else if (numericKinds.has(kind)) {
    if (typeof value !== 'number') return operation === 'neq'
    comparison = value - Number(input)
  } else {
    const values = Array.isArray(value) ? value : [String(value ?? '')]
    const search = input.toLocaleLowerCase('ru')
    if (operation === 'contains' || operation === 'not-contains') {
      const contains = kind === 'multi-select' ? values.includes(input)
        : values.some(item => item.toLocaleLowerCase('ru').includes(search))
      return operation === 'contains' ? contains : !contains
    }
    if (operation === 'starts') return values.some(item => item.toLocaleLowerCase('ru').startsWith(search))
    if (operation === 'ends') return values.some(item => item.toLocaleLowerCase('ru').endsWith(search))
    const equal = values.some(item => kind === 'select' || kind === 'multi-select' ? item === input : textEquality.compare(item, input) === 0)
    return operation === 'neq' ? !equal : equal
  }
  if (operation === 'gt') return comparison > 0
  if (operation === 'gte') return comparison >= 0
  if (operation === 'lt') return comparison < 0
  if (operation === 'lte') return comparison <= 0
  return operation === 'neq' ? comparison !== 0 : comparison === 0
}

export function compareCells(a: Cell | undefined, b: Cell | undefined, kind: FieldKind, direction: SortRule['direction']) {
  if (kind === 'date') {
    const start = (value: Cell | undefined) => {
      const day = dateInputValue(value)
      const time = typeof value === 'string' ? /^[T ](\d{2}:\d{2})/.exec(value.slice(10))?.[1] : undefined
      return day && time ? day + 'T' + time : day
    }
    a = start(a); b = start(b)
  }
  if (kind === 'created-at' || kind === 'edited-at') {
    a = typeof a === 'string' && a ? Date.parse(a) : undefined
    b = typeof b === 'string' && b ? Date.parse(b) : undefined
  }
  if (kind === 'checkbox') { a = a === true; b = b === true }
  const emptyA = isEmptyCell(a), emptyB = isEmptyCell(b)
  if (emptyA || emptyB) return Number(emptyA) - Number(emptyB)
  if (kind === 'number' || kind === 'formula') {
    // Older cells can retain text after a field type change. Keep those
    // values below valid numbers rather than mixing numeric and text order.
    const invalidA = typeof a !== 'number', invalidB = typeof b !== 'number'
    if (invalidA || invalidB) return invalidA && invalidB ? collator.compare(String(a), String(b)) : Number(invalidA) - Number(invalidB)
  }
  const comparison = typeof a === 'number' && typeof b === 'number' ? a - b : collator.compare(String(a), String(b))
  return direction === 'desc' ? -comparison : comparison
}
