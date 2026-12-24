import { dateInputValue, type Cell } from './model'

const dayMs = 86_400_000

export function localDateKey(date = new Date()) {
  return [String(date.getFullYear()).padStart(4, '0'), String(date.getMonth() + 1).padStart(2, '0'),
    String(date.getDate()).padStart(2, '0')].join('-')
}

export function utcDay(key: string) {
  return Date.parse(key + 'T00:00:00Z')
}

export function dayDifference(from: string, to: string) {
  return Math.round((utcDay(to) - utcDay(from)) / dayMs)
}

export function shiftDay(key: string, days: number) {
  return new Date(utcDay(key) + days * dayMs).toISOString().slice(0, 10)
}

export function shiftDate(value: Cell | undefined, days: number) {
  if (typeof value !== 'string') return value
  return value.split('|').map(part => {
    const key = dateInputValue(part)
    if (!key) return part
    const shifted = shiftDay(key, days)
    return dateInputValue(shifted) ? shifted + part.slice(10) : part
  }).join('|')
}

export const datePeriods = {
  today: 'Сегодня',
  tomorrow: 'Завтра',
  yesterday: 'Вчера',
  'this-week': 'На этой неделе',
  'next-week': 'На следующей неделе',
  'this-month': 'В этом месяце',
  'past-7': 'Последние 7 дней',
  'next-7': 'Ближайшие 7 дней',
} as const

type DatePeriod = keyof typeof datePeriods

export function isDatePeriod(value: string): value is DatePeriod {
  return Object.hasOwn(datePeriods, value)
}

export function periodBounds(period: DatePeriod, today: string): [string, string] {
  switch (period) {
    case 'today': return [today, today]
    case 'tomorrow': return [shiftDay(today, 1), shiftDay(today, 1)]
    case 'yesterday': return [shiftDay(today, -1), shiftDay(today, -1)]
    case 'past-7': return [shiftDay(today, -6), today]
    case 'next-7': return [today, shiftDay(today, 6)]
    case 'this-month': {
      const first = today.slice(0, 7) + '-01'
      const following = new Date(utcDay(first))
      following.setUTCMonth(following.getUTCMonth() + 1)
      return [first, shiftDay(following.toISOString().slice(0, 10), -1)]
    }
    default: {
      const weekday = (new Date(utcDay(today)).getUTCDay() + 6) % 7
      const monday = shiftDay(today, -weekday + (period === 'next-week' ? 7 : 0))
      return [monday, shiftDay(monday, 6)]
    }
  }
}
