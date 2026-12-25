import { dayDifference, shiftDate } from './calendarDates'
import { dateInputValue, isChoice, statusOptions, type BoardGrouping, type Cell, type Field, type Row } from './model'

const dates = {
  past: ['Более 30 дней назад', -31], monthPast: ['Последние 30 дней', -14],
  weekPast: ['Последние 7 дней', -4], yesterday: ['Вчера', -1], today: ['Сегодня', 0], tomorrow: ['Завтра', 1], dayAfterTomorrow: ['Послезавтра', 2],
  weekNext: ['Следующие 7 дней', 4], monthNext: ['Следующие 30 дней', 14], future: ['После 30 дней', 31],
} as const
const dayMs = 86_400_000
const groupCollator = new Intl.Collator('ru', { numeric: true, sensitivity: 'base' })
const numericKey = (key: string) => key.trim() && Number.isFinite(Number(key)) ? Number(key) : undefined

function localDate(offset = 0) {
  const d = new Date()
  d.setDate(d.getDate() + offset)
  return [String(d.getFullYear()).padStart(4, '0'), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0')].join('-')
}

export function boardGroups(rows: Row[], field: Field, options: BoardGrouping = {}) {
  const relative = field.kind === 'date' && options.dateMode !== 'exact'
  const today = Date.parse(localDate() + 'T00:00:00Z')
  const labelledDate = (key: string) => Object.hasOwn(dates, key) ? dates[key as keyof typeof dates] : undefined
  function keyOf(value?: Cell): string {
    if (field.kind === 'checkbox') return value === true ? 'true' : 'false'
    if (field.kind !== 'date') return String(value ?? '')
    const day = dateInputValue(value)
    if (!day || !relative) return day
    const diff = (Date.parse(day + 'T00:00:00Z') - today) / dayMs
    if (diff < -30) return 'past'
    if (diff < -7) return 'monthPast'
    if (diff < -1) return 'weekPast'
    if (diff === -1) return 'yesterday'
    if (diff === 0) return 'today'
    if (diff === 1) return 'tomorrow'
    if (diff === 2) return 'dayAfterTomorrow'
    if (diff <= 7) return 'weekNext'
    return diff <= 30 ? 'monthNext' : 'future'
  }
  const bucket = new Map<string, Row[]>()
  for (const row of rows) {
    const value = row.cells[field.id]
    const keys = field.kind === 'multi-select' && Array.isArray(value) && value.length ? [...new Set(value)] : [keyOf(value)]
    for (const key of keys) {
      if (!bucket.has(key)) bucket.set(key, [])
      bucket.get(key)?.push(row)
    }
  }
  const seed = isChoice(field.kind) ? statusOptions(field) : field.kind === 'checkbox' ? ['false','true'] : relative ? Object.keys(dates) : []
  const keys = [...new Set([...seed, ...bucket.keys(), ...(field.kind === 'checkbox' ? [] : [''])])]
  const label = (key: string) => !key ? 'Без значения'
    : field.kind === 'checkbox' ? (key === 'true' ? 'Отмечено' : 'Не отмечено') : relative ? labelledDate(key)?.[0] ?? key : key
  if (field.kind === 'date') {
    keys.sort((a, b) => {
      if (!a || !b) return a ? -1 : b ? 1 : 0
      const diff = relative ? (labelledDate(a)?.[1] ?? 0) - (labelledDate(b)?.[1] ?? 0) : a.localeCompare(b)
      return options.order === 'desc' ? -diff : diff
    })
  } else if (field.kind === 'number' && options.order) {
    keys.sort((a, b) => {
      if (!a || !b) return a ? -1 : b ? 1 : 0
      const left = numericKey(a), right = numericKey(b)
      if (left === undefined || right === undefined) {
        return left === undefined && right === undefined ? groupCollator.compare(a, b) : left === undefined ? 1 : -1
      }
      return (left - right) * (options.order === 'desc' ? -1 : 1)
    })
  } else if (options.order) keys.sort((a, b) => groupCollator.compare(label(a), label(b)) * (options.order === 'desc' ? -1 : 1))
  return keys.map(key => {
    const value: Cell = field.kind === 'number' ? numericKey(key) ?? key : field.kind === 'multi-select' ? (key ? [key] : []) : field.kind === 'checkbox' ? key === 'true' : relative && labelledDate(key) ? localDate(labelledDate(key)![1]) : key
    return { key, label: label(key), rows: bucket.get(key) ?? [], value }
  })
}


export function rowsInVisibleGroups(rows: Row[], field?: Field, options?: BoardGrouping) {
  if (!field || !options?.hiddenKeys?.length) return rows
  const hidden = new Set(options.hiddenKeys)
  const visible = new Set(boardGroups(rows, field, options).flatMap(group => hidden.has(group.key) ? [] : group.rows.map(row => row.id)))
  return rows.filter(row => visible.has(row.id))
}

export function moveBoardValue(field: Field, from: string, value: Cell, previous?: Cell): Cell {
  if (field.kind === 'date') {
    const start = dateInputValue(previous), target = dateInputValue(value)
    if (start && target) return shiftDate(previous, dayDifference(start, target)) ?? value
  }
  if (field.kind !== 'multi-select' || !Array.isArray(value)) return value
  if (!value.length) return []
  return [...new Set([...(Array.isArray(previous) ? previous.filter(option => option !== from) : []), ...value])]
}
