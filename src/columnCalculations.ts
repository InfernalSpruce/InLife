import { isEmptyCell } from './databaseRules'
import type { Cell, ColumnCalculation, FieldKind } from './model'

const general = [
  ['none', 'Без итога'],
  ['count', 'Количество записей'],
  ['filled', 'Заполнено'],
  ['empty', 'Пусто'],
  ['unique', 'Уникальные значения'],
  ['filled-percent', '% заполнено'],
] as const

const numeric = [
  ['sum', 'Сумма'],
  ['average', 'Среднее'],
  ['min', 'Минимум'],
  ['max', 'Максимум'],
] as const

const checkbox = [
  ['checked', 'Отмечено'],
  ['checked-percent', '% отмечено'],
] as const

export function calculationChoices(kind: FieldKind) {
  if (kind === 'number' || kind === 'formula' || kind === 'rollup') return [...general, ...numeric]
  if (kind === 'checkbox') return [...general, ...checkbox]
  return general
}

const numberFormat = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 8 })
const percentFormat = new Intl.NumberFormat('ru-RU', { style: 'percent', maximumFractionDigits: 1 })

export function calculateColumn<T>(mode: ColumnCalculation, rows: T[], read: (row: T) => Cell | undefined) {
  if (mode === 'count') return numberFormat.format(rows.length)
  const unique = new Set<string>()
  let filled = 0, checked = 0, numericCount = 0, sum = 0, average = 0, min = Infinity, max = -Infinity
  for (const row of rows) {
    const value = read(row)
    if (isEmptyCell(value)) continue
    filled++
    if (mode === 'unique') unique.add(JSON.stringify(Array.isArray(value) ? [...new Set(value)].sort() : value))
    if (value === true) checked++
    if (typeof value === 'number' && Number.isFinite(value)) {
      numericCount++
      sum += value
      if (mode === 'average') average = average * ((numericCount - 1) / numericCount) + value / numericCount
      min = Math.min(min, value)
      max = Math.max(max, value)
    }
  }
  switch (mode) {
    case 'filled': return numberFormat.format(filled)
    case 'empty': return numberFormat.format(rows.length - filled)
    case 'unique': return numberFormat.format(unique.size)
    case 'checked': return numberFormat.format(checked)
    case 'filled-percent': return rows.length ? percentFormat.format(filled / rows.length) : '—'
    case 'checked-percent': return rows.length ? percentFormat.format(checked / rows.length) : '—'
    case 'sum': return Number.isFinite(sum) ? numberFormat.format(sum) : '—'
    case 'average': {
      const result = Number.isFinite(sum) ? sum / numericCount : average
      return numericCount && Number.isFinite(result) ? numberFormat.format(result) : '\u2014'
    }
    case 'min': return numericCount ? numberFormat.format(min) : '—'
    case 'max': return numericCount ? numberFormat.format(max) : '—'
    default: return '—'
  }
}
