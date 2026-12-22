import { dateRangeValue } from './model'

const dayMs = 86_400_000
const zoneFormatters = new Map<string, Intl.DateTimeFormat>()
const ambiguousDate = 'Не удалось однозначно определить часовой пояс части дат Buildin. Исходное местное время сохранено.'

function annotateTime(value: string, zone: string, warn?: (message: string) => void) {
  const match = /^(\d{4}[-/]\d{2}[-/]\d{2})[T ](\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?)$/.exec(value)
  if (!zone || !match) return value
  const local = Date.parse(match[1].replaceAll('/', '-') + 'T' + match[2] + 'Z')
  if (!Number.isFinite(local)) return value
  try {
    let formatter = zoneFormatters.get(zone)
    if (!formatter) {
      formatter = new Intl.DateTimeFormat('en', { timeZone: zone, timeZoneName: 'longOffset', hour: 'numeric' })
      zoneFormatters.set(zone, formatter)
    }
    const offsetAt = (time: number) => formatter.formatToParts(time).find(part => part.type === 'timeZoneName')?.value
    const candidates = new Set([offsetAt(local - dayMs), offsetAt(local), offsetAt(local + dayMs)])
    const valid = [...candidates].flatMap(candidate => {
      if (candidate === 'GMT') return offsetAt(local) === 'GMT' ? ['Z'] : []
      const offset = /^GMT([+-])(\d{2}):(\d{2})$/.exec(candidate ?? '')
      if (!offset) return []
      const minutes = (Number(offset[2]) * 60 + Number(offset[3])) * (offset[1] === '-' ? -1 : 1)
      return offsetAt(local - minutes * 60_000) === candidate ? [candidate!.slice(3)] : []
    })
    if (valid.length === 1) return value + valid[0]
  } catch { /* Leave an unknown zone as local wall time. */ }
  warn?.(ambiguousDate)
  return value
}

export function buildinDateValue(source: unknown, warn?: (message: string) => void) {
  const data = source && typeof source === 'object' ? source as Record<string, unknown> : {}
  const asText = (value: unknown) => typeof value === 'string' ? value : ''
  const [start, end] = asText(source).split('|')
  const zone = asText(data.time_zone ?? data.timezone ?? data.timeZone).trim()
  return dateRangeValue(annotateTime(asText(data.start) || start, zone, warn),
    annotateTime(asText(data.end) || end || '', zone, warn))
}
