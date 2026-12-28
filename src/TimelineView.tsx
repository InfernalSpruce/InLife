import { ChevronLeft, ChevronRight } from 'lucide-react'
import { useRef, type CSSProperties } from 'react'
import { boardGroups } from './boardGroups'
import { GroupLabel } from './GroupLabel'
import { itemIcon } from './IconPicker'
import { SettingsSelect } from './SettingsSelect'
import { dateEndValue, dateInputValue, titleOf, type Field, type Page, type Row, type TableView } from './model'
import { localDateKey } from './calendarDates'

const DAY = 86_400_000
type TimelineScale = NonNullable<TableView['timelineScale']>
const dateLabel = new Intl.DateTimeFormat('ru', { dateStyle: 'medium', timeZone: 'UTC' })
const dayLabel = new Intl.DateTimeFormat('ru', { day: 'numeric', month: 'short', timeZone: 'UTC' })
const monthLabel = new Intl.DateTimeFormat('ru', { month: 'short', year: 'numeric', timeZone: 'UTC' })
const parse = (value: string) => value ? Date.parse(value + 'T00:00:00Z') : NaN

export function timelineDates(row: Row, field: Field, endFieldId?: string) {
  const value = row.cells[field.id]
  const start = parse(dateInputValue(value))
  if (!Number.isFinite(start)) return undefined
  const finish = parse((endFieldId ? dateInputValue(row.cells[endFieldId]) : '') || dateEndValue(value))
  return { start, end: Number.isFinite(finish) ? Math.max(start, finish) : start }
}

export function Timeline({ rows, pages, field, groupField, view, openPage, updateView }: {
  rows: Row[]; pages: Map<string, Page>; field: Field; groupField?: Field; view: TableView
  openPage: (id: string) => void; updateView: (patch: Partial<TableView>) => void
}) {
  const host = useRef<HTMLDivElement>(null)
  const grid = useRef<HTMLDivElement>(null)
  const group = view.boardGroup
  const groups = groupField ? boardGroups(rows, groupField, group).filter(item =>
    !group?.hiddenKeys?.includes(item.key) && (!group?.hideEmpty || item.rows.length > 0)) : [{ key: '', label: '', rows }]
  const visible = groups.flatMap(item => item.rows)
  const periods = new Map(visible.map(row => [row.id, timelineDates(row, field, view.endFieldId)]))
  const dated = [...periods.values()].filter(item => item !== undefined)
  const today = parse(localDateKey())
  let start = dated.reduce((value, item) => Math.min(value, item.start), Infinity)
  let end = dated.reduce((value, item) => Math.max(value, item.end), -Infinity)
  if (!dated.length) { start = today; end = today }
  const span = (end - start) / DAY + 1
  const scale = view.timelineScale ?? 'auto'
  const step = Math.max(scale === 'day' ? 1 : scale === 'week' ? 7 : scale === 'month' ? 30 : span > 120 ? 30 : span > 31 ? 7 : 1,
    Math.ceil(span / 360))
  // Use real month boundaries at month scale; a bound prevents an outlier date from producing thousands of tick nodes.
  const monthScale = step >= 28
  if (monthScale) {
    const first = new Date(start)
    first.setUTCDate(1)
    start = first.getTime()
  }
  end += DAY
  end = Math.max(end, start + (monthScale ? 31 : step * 7) * DAY)
  const ticks: number[] = []
  for (let time = start; time < end && ticks.length < 400;) {
    ticks.push(time)
    if (monthScale) {
      const next = new Date(time)
      next.setUTCMonth(next.getUTCMonth() + Math.max(1, Math.ceil(step / 30)))
      time = next.getTime()
    } else time += step * DAY
  }
  const total = end - start
  const percent = (time: number) => (time - start) / total * 100
  const todayInRange = today >= start && today < end
  const axisWidth = Math.min(20_000, Math.max(420, ticks.length * (step === 1 ? 64 : 92)))
  function move(direction: number) {
    if (host.current) host.current.scrollLeft += direction * Math.max(180, host.current.clientWidth - 180)
  }
  function showToday() {
    const area = host.current
    const axis = grid.current?.querySelector<HTMLElement>('.timeline-axis')
    if (area && axis) area.scrollLeft = Math.max(0, percent(today) / 100 * axis.offsetWidth - (area.clientWidth - axis.offsetLeft) / 2)
  }
  function marks() {
    return <>{ticks.map(time => <span className="timeline-grid-line" key={time} style={{ left: percent(time) + '%' }}/>)}
      {todayInRange && <span className="timeline-today-line" style={{ left: percent(today) + '%' }}/>}</>
  }
  function rowName(row: Row) {
    const page = pages.get(row.pageId)
    const Icon = itemIcon(page?.icon)
    return <button type="button" className="timeline-name timeline-sticky" data-export-record={row.pageId} onClick={() => openPage(row.pageId)}>
      {view.showIcons !== false && <Icon size={16} aria-hidden="true"/>}<span>{titleOf(page)}</span>
    </button>
  }
  if (!visible.length) return <p className="layout-empty">Нет записей для показа на таймлайне.</p>
  return <section className="view-timeline">
    <div className="timeline-toolbar" data-export-control>
      <span className="timeline-range">{dateLabel.formatRange(start, end - DAY)}</span>
      <div className="timeline-controls">
        <SettingsSelect label="Масштаб таймлайна" value={scale} onChange={event => updateView({ timelineScale: event.target.value as TimelineScale })}>
          <option value="auto">Авто</option><option value="day">Дни</option><option value="week">Недели</option><option value="month">Месяцы</option>
        </SettingsSelect>
        {todayInRange && <button type="button" className="button ghost small" onClick={showToday}>Сегодня</button>}
        <button type="button" className="icon-button" aria-label="Раньше" onClick={() => move(-1)}><ChevronLeft size={17}/></button>
        <button type="button" className="icon-button" aria-label="Позже" onClick={() => move(1)}><ChevronRight size={17}/></button>
      </div>
    </div>
    {!dated.length && <p className="timeline-undated-note">Заполните даты в записях, чтобы разместить их на шкале.</p>}
    <div ref={host} className="timeline-scroll" tabIndex={0} aria-label="Временная шкала">
      <div ref={grid} className="timeline-grid" style={{ '--timeline-width': axisWidth + 'px' } as CSSProperties}>
        <div className="timeline-grid-lines" aria-hidden="true">{marks()}</div>
        <div className="timeline-sticky timeline-heading">Название</div>
        <div className="timeline-axis">
          {ticks.map(time => <time key={time} dateTime={new Date(time).toISOString().slice(0,10)} style={{ left: percent(time) + '%' }}>
            {(monthScale ? monthLabel : dayLabel).format(time)}
          </time>)}
        </div>
        {groups.map(item => <TimelineLane key={item.key}
          heading={groupField ? <><GroupLabel field={groupField} group={item}/><span className="timeline-count">{item.rows.length}</span></> : undefined}>
          {item.rows.map(row => {
            const period = periods.get(row.id)
            const when = period && dateLabel.formatRange(period.start, period.end)
            return <div key={row.id} className="timeline-row" data-record-menu={row.pageId}>
              {rowName(row)}
              <div className="timeline-track">
                {period ? <button className="timeline-bar" type="button" title={when} aria-label={titleOf(pages.get(row.pageId)) + ': ' + when}
                  style={{ left: percent(period.start) + '%', width: (percent(period.end + DAY) - percent(period.start)) + '%' }}
                  onClick={() => openPage(row.pageId)}><span>{titleOf(pages.get(row.pageId))}</span></button>
                  : <span className="timeline-no-date">Без даты</span>}
              </div>
            </div>
          })}
        </TimelineLane>)}
      </div>
    </div>
  </section>
}

function TimelineLane({ heading, children }: { heading?: React.ReactNode; children: React.ReactNode }) {
  return <div className="timeline-lane">{heading && <><div className="timeline-sticky timeline-group">{heading}</div><div className="timeline-group-track"/></>}{children}</div>
}
