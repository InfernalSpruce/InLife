import { dayDifference, localDateKey as dateKey, shiftDay } from './calendarDates'
import { GroupLabel } from './GroupLabel'
import { boardGroups } from './boardGroups'
import { PageCoverPreview } from './PageMedia'
import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { CalendarClock, ChevronLeft, ChevronRight, Plus, X } from 'lucide-react'
import { dateCellText, dateEndValue, dateInputValue, optionColor, titleOf, type Cell, type Field, type Page, type Row, type TableView } from './model'
import { formattedNumber } from './fieldValues'

import { itemIcon } from './IconPicker'

type RecordsProps = {
  rows: Row[]
  showIcons?: boolean
  pages: Map<string, Page>
  openPage: (id: string) => void
}

type LayoutProps = RecordsProps & {
  field: Field
  addRow: (cells: Record<string, Cell>, parentRowId?: string) => void
  updateCell: (row: Row, field: Field, value: Cell) => void
  moveRow: (row: Row, cells: Record<string, Cell>) => void
}

function RecordButton({ row, pages, openPage, showIcons }: Omit<RecordsProps, 'rows'> & { row: Row }) {
  const page = pages.get(row.pageId)
  const Icon = itemIcon(page?.icon)
  return <button className="record-link" onClick={() => openPage(row.pageId)}>
    {showIcons && <Icon size={16} aria-hidden="true" />}<span>{titleOf(page)}</span>
  </button>
}

type WithRecordActions = { recordActions: (row: Row) => ReactNode }

export function RecordList({ rows, pages, openPage, showIcons, recordActions }: RecordsProps & WithRecordActions) {
  if (!rows.length) return <p className="layout-empty">Записей пока нет.</p>
  return <ul className="record-list">{rows.map(row =>
    <li key={row.id} data-export-record={row.pageId} className="list-record-row">
      <RecordButton row={row} pages={pages} openPage={openPage} showIcons={showIcons} />
      {recordActions(row)}
    </li>
  )}</ul>
}

export function StatusBoard({ rows, pages, openPage, showIcons, field, addRow, updateCell, moveRow, subgroup, view, visibleFields, displayValue, recordActions }: LayoutProps & {
  subgroup?: Field
  view: TableView
  visibleFields: Field[]
  recordActions: (row: Row) => ReactNode
  displayValue: (row: Row, field: Field) => Cell | undefined
}) {
  const dragged = useRef<{ id: string; key: string } | null>(null)
  const [target, setTarget] = useState('')
  const [expanded, setExpanded] = useState<Record<string, number>>({})
  const children = new Map<string, Row[]>()
  if (view.showSubitems) for (const row of rows) {
    if (!row.parentRowId) continue
    const group = children.get(row.parentRowId) ?? []
    group.push(row)
    children.set(row.parentRowId, group)
  }
  const rowIds = new Set(rows.map(row => row.id))
  const mainRows = view.showSubitems ? rows.filter(row => !row.parentRowId || !rowIds.has(row.parentRowId)) : rows
  const filterGroup = (group: ReturnType<typeof boardGroups>[number], options?: TableView['boardGroup']) =>
    !options?.hiddenKeys?.includes(group.key) && (!options?.hideEmpty || !!group.rows.length)
  const lanes = subgroup ? boardGroups(mainRows, subgroup, view.boardSubgroup).filter(group => filterGroup(group, view.boardSubgroup))
    : [{ key: '', label: '', rows: mainRows, value: '' }]
  const order = boardGroups(mainRows, field, view.boardGroup)
  const byId = new Map(rows.map(row => [row.id, row]))
  const props = { pages, openPage, showIcons }
  function clearDrag() { dragged.current = null; setTarget('') }

  return <div className="board-scroll" data-card-size={view.boardCardSize ?? 'normal'} aria-label="Колонки доски" tabIndex={0}
    onDragOverCapture={event => {
      if (!dragged.current) return
      const strip = event.currentTarget
      const rect = strip.getBoundingClientRect()
      if (event.clientX > rect.right - 32) strip.scrollLeft += 18
      else if (event.clientX < rect.left + 32) strip.scrollLeft -= 18
    }}>
    {lanes.map(lane => <section key={lane.key} className="board-lane">
      {subgroup && <h3 className="board-lane-title">{<GroupLabel field={subgroup} group={lane}/>}<span>{lane.rows.length}</span></h3>}
      <div className="board-columns">{boardGroups(lane.rows, field, view.boardGroup).filter(group => filterGroup(group, view.boardGroup)).map(group => {
        const key = JSON.stringify([lane.key, group.key])
        const batch = view.batchSize === 0 ? Math.max(1, group.rows.length) : view.batchSize ?? 24
        const limit = expanded[key] ?? batch
        const baseCells = { [field.id]: group.value, ...(subgroup ? { [subgroup.id]: lane.value } : {}) }
        return <section className={'board-column' + (target === key ? ' drop-target' : '')} aria-label={group.label} key={group.key}
          onDragOver={event => {
            if (!dragged.current || dragged.current.key === key) return
            event.preventDefault()
            event.stopPropagation()
            event.dataTransfer.dropEffect = 'move'
            setTarget(key)
          }}
          onDragLeave={event => {
            if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) setTarget('')
          }}
          onDrop={event => {
            const source = dragged.current
            if (!source) return
            event.preventDefault()
            event.stopPropagation()
            const row = byId.get(source.id)
            if (row && source.key !== key) {
              const [laneKey, groupKey] = JSON.parse(source.key) as [string, string]
              const moveValue = (property: Field, from: string, value: Cell): Cell => {
                if (property.kind !== 'multi-select' || !Array.isArray(value)) return value
                if (!value.length) return []
                const previous = row.cells[property.id]
                return [...new Set([...(Array.isArray(previous) ? previous.filter(option => option !== from) : []), ...value])]
              }
              moveRow(row, { ...(groupKey !== group.key ? { [field.id]: moveValue(field, groupKey, group.value) } : {}),
                ...(subgroup && laneKey !== lane.key ? { [subgroup.id]: moveValue(subgroup, laneKey, lane.value) } : {}) })
            }
            clearDrag()
          }}>
          <div className="board-column-title">
            <h3><GroupLabel field={field} group={group}/></h3>
            <span>{group.rows.length}</span>
            <button type="button" className="icon-button" aria-label={'Добавить запись в «' + group.label + '»'} onClick={() => addRow(baseCells)}><Plus size={16} /></button>
          </div>
          {group.rows.slice(0, limit).map(row => <article className="board-card" key={row.id} data-export-record={row.pageId}
            onClick={event => {
              if (event.target instanceof Element && !event.target.closest('button,a,input,select,textarea,label,[popover]')) openPage(row.pageId)
            }} data-wrap={view.wrapContent !== false}
            data-orientation={view.cardOrientation ?? 'landscape'} data-fit={!!view.fitCardImage} draggable onDragStart={event => {
            event.stopPropagation()
            event.dataTransfer.effectAllowed = 'move'
            event.dataTransfer.setData('application/x-listva-record', row.id)
            dragged.current = { id: row.id, key }
          }} onDragEnd={clearDrag}>
            {view.cardPreview === 'cover' && pages.get(row.pageId)?.cover &&
              <div className="board-preview"><PageCoverPreview value={pages.get(row.pageId)!.cover!} position={pages.get(row.pageId)?.coverPosition}/></div>}
            <div className="card-record-actions">{recordActions(row)}</div>
            <RecordButton row={row} {...props} />
            <div className="board-card-fields" data-property-names={!!view.showPropertyNames}>
              {visibleFields.map(property => {
                const value = displayValue(row, property)
                if (property.id === field.id && field.kind === 'select') return <select key={property.id} className="status-select option-chip"
                  title={property.name} aria-label={'Вариант для записи «' + titleOf(pages.get(row.pageId)) + '»'} data-color={optionColor(field, String(value ?? ''))} value={String(value ?? '')}
                  onChange={event => updateCell(row, field, event.target.value)}>
                  {order.map(item => <option value={item.key} key={item.key}>{item.label}</option>)}
                </select>
                if (property.kind === 'checkbox') return <label className="board-property" key={property.id}>
                  <input type="checkbox" checked={value === true} onChange={event => updateCell(row, property, event.target.checked)} />{property.name}
                </label>
                if (value == null || value === '') return null
                if (property.kind === 'multi-select' && Array.isArray(value)) return <span key={property.id} className="board-property">{view.showPropertyNames && property.name + ' · '}{value.map(option =>
                  <span key={option} className="option-chip" data-color={optionColor(property, option)}>{option}</span>)}</span>
                if (property.kind === 'select') return <span key={property.id} className="option-chip" data-color={optionColor(property, String(value))}>{view.showPropertyNames && property.name + ' · '}{String(value)}</span>
                return <span className="board-property" key={property.id} title={property.name}>{view.showPropertyNames && property.name + ' · '}{property.kind === 'date' ? dateCellText(value, property.showTime, property.dateFormat)
                  : Array.isArray(value) ? value.join(', ') : typeof value === 'number' ? formattedNumber(value, property) : String(value)}</span>
              })}
            </div>
            {view.showSubitems && <details className="board-subitems">
              <summary>Подпункты{children.has(row.id) ? ' · ' + children.get(row.id)!.length : ''}</summary>
              {children.get(row.id)?.map(child => <RecordButton key={child.id} row={child} {...props} />)}
              <button type="button" className="button ghost small" onClick={() => addRow(baseCells, row.id)}><Plus size={14} /> Подпункт</button>
            </details>}
          </article>)}
          {group.rows.length > limit && <button type="button" className="button ghost small" onClick={() => setExpanded(current => ({ ...current, [key]: limit + batch }))}>Ещё {group.rows.length - limit}</button>}
        </section>
      })}</div>
    </section>)}
    {!lanes.length && <p className="layout-empty">Нет видимых групп.</p>}
  </div>
}

const monthName = new Intl.DateTimeFormat('ru', { month: 'long', year: 'numeric' })
const dayName = new Intl.DateTimeFormat('ru', { day: 'numeric', month: 'long', year: 'numeric' })
const weekdays = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс']

const shortDay = new Intl.DateTimeFormat('ru', { day: 'numeric', month: 'short' })

function shiftDate(value: Cell | undefined, days: number) {
  if (typeof value !== 'string') return value
  return value.split('|').map(part => {
    const key = dateInputValue(part)
    if (!key) return part
    const shifted = shiftDay(key, days)
    return dateInputValue(shifted) ? shifted + part.slice(10) : part
  }).join('|')
}

export function DateCalendar({ rows, pages, openPage, showIcons, field, endFieldId, colorField, week, hideWeekends, points, addRow, moveRow, recordActions,
  selectedKey, revealPageId, selectDay, today, setWeek, readOnly }: WithRecordActions & Omit<LayoutProps, 'updateCell'> & {
  selectedKey: string
  revealPageId?: string
  selectDay: (day: string) => void
  today: string
  setWeek: (week: boolean) => void
  readOnly?: boolean
  endFieldId?: string
  colorField?: Field
  hideWeekends?: boolean
  points?: boolean
  week?: boolean
}) {
  const agenda = useRef<HTMLElement>(null)
  const drag = useRef<{ id: string; day: string } | null>(null)
  const [targetDay, setTargetDay] = useState('')
  const [reschedule, setReschedule] = useState<{ id: string; next: string }>()
  const [notice, setNotice] = useState('')
  function moveRecord(row: Row, from: string, to: string) {
    if (!dateInputValue(to) || !dateInputValue(from) || from === to) return
    const days = dayDifference(from, to)
    const start = shiftDate(row.cells[field.id], days)
    if (start === undefined || start === row.cells[field.id]) return
    const changes: Record<string, Cell> = { [field.id]: start }
    if (endFieldId && endFieldId !== field.id) {
      const finish = shiftDate(row.cells[endFieldId], days)
      if (finish !== undefined) changes[endFieldId] = finish
    }
    moveRow(row, changes)
    selectDay(to)
    setNotice('Запись «' + titleOf(pages.get(row.pageId)) + '» перенесена на ' + dayName.format(new Date(to + 'T12:00:00')) + '.')
  }
  const selectedDay = new Date(selectedKey + 'T12:00:00')
  const year = selectedDay.getFullYear()
  const month = selectedDay.getMonth()
  const firstDay = new Date(year, month, 1)
  const offset = (firstDay.getDay() + 6) % 7
  const daysInMonth = new Date(year, month + 1, 0).getDate()
  const monday = selectedDay.getDate() - (selectedDay.getDay() + 6) % 7
  const days = Array.from({ length: week ? 7 : Math.ceil((offset + daysInMonth) / 7) * 7 },
    (_, index) => new Date(year, month, (week ? monday : 1 - offset) + index))
    .filter(day => !hideWeekends || (day.getDay() !== 0 && day.getDay() !== 6))
  const navigate = (direction: 1 | -1) => showDay(week
    ? new Date(year, month, selectedDay.getDate() + direction * 7) : new Date(year, month + direction, 1))
  const toolbarTitle = week ? shortDay.format(days[0]) + ' — ' + dayName.format(days[days.length - 1]) : monthName.format(firstDay).replace(/\s+г\.?$/iu, '')

  function entrySpan(row: Row) {
    const start = dateInputValue(row.cells[field.id])
    const storedEnd = (endFieldId && dateInputValue(row.cells[endFieldId])) || dateEndValue(row.cells[field.id])
    return { start, end: storedEnd > start ? storedEnd : start }
  }
  const daysByKey = new Map(days.map(date => [dateKey(date), [] as Row[]]))
  const visibleDates = [...daysByKey.keys()]
  const first = visibleDates[0], last = visibleDates[visibleDates.length - 1]
  const separateAgenda = !daysByKey.has(selectedKey)
  const selectedRows: Row[] = []
  const undatedRows: Row[] = []
  for (const row of rows) {
    const { start, end } = entrySpan(row)
    if (!start) { undatedRows.push(row); continue }
    if (points) {
      daysByKey.get(start)?.push(row)
      if (end !== start) daysByKey.get(end)?.push(row)
      if (separateAgenda && (selectedKey === start || selectedKey === end)) selectedRows.push(row)
      continue
    }
    if (separateAgenda && selectedKey >= start && selectedKey <= end) selectedRows.push(row)
    if (end < first || start > last) continue
    for (const key of visibleDates) {
      if (key > end) break
      if (key >= start) daysByKey.get(key)?.push(row)
    }
  }
  const datedRows = daysByKey.get(selectedKey) ?? selectedRows
  const revealRow = useRef<HTMLLIElement>(null)
  const revealNotice = useRef<HTMLParagraphElement>(null)
  const hiddenCreated = revealPageId && !rows.some(row => row.pageId === revealPageId)
  const revealed = useRef<string>(undefined)
  useLayoutEffect(() => {
    const target = revealRow.current ?? revealNotice.current
    if (!revealPageId || revealed.current === revealPageId || !target) return
    target.scrollIntoView({ block: 'nearest' })
    revealed.current = revealPageId
  })

  function agendaRecord(row: Row, undated = false) {
    const name = titleOf(pages.get(row.pageId))
    const { start, end } = entrySpan(row)
    const dateValue = row.cells[field.id]
    const startTime = typeof dateValue === 'string' ? /[T ](\d{2}:\d{2})/.exec(dateValue)?.[1] : undefined
    const caption = start && start !== end ? shortDay.format(new Date(start + 'T12:00:00')) + ' — ' + shortDay.format(new Date(end + 'T12:00:00'))
      : startTime
    const editing = reschedule?.id === row.id
    return <li ref={!undated && row.pageId === revealPageId ? revealRow : undefined} key={row.id} data-export-record={row.pageId}>
      <div className="calendar-record-row">
        <div className="calendar-record-label">
          <RecordButton row={row} pages={pages} openPage={openPage} showIcons={showIcons}/>
          {caption && <small className="calendar-record-dates">{caption}</small>}
        </div>
        {!readOnly && <button type="button" className="icon-button calendar-reschedule"
          aria-label={(undated ? 'Назначить дату для «' : 'Перенести «') + name + '»'} aria-expanded={editing}
          title={undated ? 'Назначить дату' : 'Перенести на другую дату'} onClick={() => {
            setNotice('')
            setReschedule(editing ? undefined : { id: row.id, next: start || selectedKey })
          }}><CalendarClock size={16}/></button>}
        {recordActions(row)}
      </div>
      {editing && <form className="calendar-reschedule-form" data-export-control onSubmit={event => {
        event.preventDefault()
        if (!dateInputValue(reschedule.next)) return
        if (undated) {
          moveRow(row, { [field.id]: reschedule.next })
          selectDay(reschedule.next)
          setNotice('Назначена дата для «' + name + '».')
        } else moveRecord(row, start, reschedule.next)
        setReschedule(undefined)
      }}>
        <input type="date" aria-label="Новая дата записи" value={reschedule.next} required
          onChange={event => setReschedule({ ...reschedule, next: event.target.value })}/>
        <button type="submit" className="button secondary small" disabled={!reschedule.next || start === reschedule.next}>
          {undated ? 'Назначить' : 'Перенести'}
        </button>
        <button type="button" className="icon-button" aria-label="Отменить перенос" onClick={() => setReschedule(undefined)}><X size={15}/></button>
      </form>}
    </li>
  }

  function showDay(date: Date, scroll = false) {
    selectDay(dateKey(date))
    setReschedule(undefined)
    if (scroll) requestAnimationFrame(() => agenda.current?.scrollIntoView({ block: 'nearest' }))
  }

  return <div className="date-calendar">
    <div className="calendar-toolbar">
      <strong aria-live="polite">{toolbarTitle}</strong>
      {!readOnly && <div className="calendar-tools" data-export-control>
        <button type="button" className="button ghost small calendar-span-toggle" aria-label={week ? 'Показать месяц' : 'Показать неделю'}
          title={week ? 'Показать месяц' : 'Показать неделю'} onClick={() => setWeek(!week)}>{week ? 'Неделя' : 'Месяц'}</button>
        <input className="calendar-jump" type="date" aria-label="Перейти к дате" value={selectedKey} onChange={event => {
          if (event.target.value) showDay(new Date(event.target.value + 'T12:00:00'))
        }} />
        <button type="button" className="button secondary small" onClick={() => showDay(new Date(today + 'T12:00:00'))}>Сегодня</button>
        <button className="icon-button" aria-label={week ? 'Предыдущая неделя' : 'Предыдущий месяц'} onClick={() => navigate(-1)}><ChevronLeft size={17} /></button>
        <button className="icon-button" aria-label={week ? 'Следующая неделя' : 'Следующий месяц'} onClick={() => navigate(1)}><ChevronRight size={17} /></button>
      </div>}
    </div>
    <div className="calendar-scroll">
      <div className="calendar-days" data-workweek={!!hideWeekends}>
        {(hideWeekends ? weekdays.slice(0, 5) : weekdays).map(day => <span className="calendar-weekday" key={day}>{day}</span>)}
        {days.map(date => {
          const key = dateKey(date)
          const entries = daysByKey.get(key) ?? []
          const active = key === selectedKey
          return <div key={key} data-drop-date={targetDay === key}
            onDragOver={event => {
              if (!drag.current || drag.current.day === key) return
              event.preventDefault()
              event.dataTransfer.dropEffect = 'move'
              setTargetDay(key)
            }} onDragLeave={event => {
              if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) setTargetDay('')
            }} onDrop={event => {
              const from = drag.current
              if (!from) return
              event.preventDefault()
              event.stopPropagation()
              const row = rows.find(item => item.id === from.id)
              if (row) moveRecord(row, from.day, key)
              drag.current = null
              setTargetDay('')
            }} className={'calendar-cell' + (date.getMonth() === month ? '' : ' other-month') + (active ? ' selected-day' : '')}>
            <div className="calendar-cell-date">
              <button type="button" className="calendar-day-number" aria-label={dayName.format(date)}
                aria-current={key === today ? 'date' : undefined} aria-pressed={active} onClick={() => showDay(date)}>{date.getDate()}</button>
              {!readOnly && <button type="button" className="calendar-cell-add" data-export-control aria-label={'Добавить запись на ' + dayName.format(date)}
                onClick={() => { showDay(date); addRow({ [field.id]: key }) }}><Plus size={14} /></button>}
            </div>
            {!!entries.length && <button type="button" className="calendar-mobile-count"
              aria-label={dayName.format(date) + ' · записей: ' + entries.length}
              onClick={() => showDay(date, true)}>
              {entries.length > 999 ? String(entries.length).slice(0, 3) + '…' : entries.length}
            </button>}
            {entries.slice(0, week ? 7 : 3).map(row => {
              const page = pages.get(row.pageId)
              const Icon = itemIcon(page?.icon)
              const color = colorField ? optionColor(colorField, String(row.cells[colorField.id] ?? '')) : undefined
              return <button type="button" key={row.id} className="calendar-event option-chip" data-color={color}
                title={titleOf(page)} data-export-record={row.pageId} draggable={!readOnly} onDragStart={event => {
                  event.stopPropagation()
                  event.dataTransfer.effectAllowed = 'move'
                  event.dataTransfer.setData('application/x-inlife-calendar-row', row.id)
                  drag.current = { id: row.id, day: key }
                  setNotice('')
                }} onDragEnd={() => { drag.current = null; setTargetDay('') }}
                onClick={() => openPage(row.pageId)}>
                {showIcons && <Icon size={12} aria-hidden="true" />}<span>{titleOf(page)}</span></button>
            })}
            {entries.length > (week ? 7 : 3) && <button type="button" className="calendar-more"
              onClick={() => showDay(date, true)}>
              Ещё {entries.length - (week ? 7 : 3)}</button>}
          </div>
        })}
      </div>
    </div>
    <section className="calendar-agenda" ref={agenda} aria-label="Записи на выбранную дату">
      <div className="calendar-toolbar">
        <h3>{dayName.format(selectedDay)}</h3>
        {!readOnly && <button className="button secondary small" data-export-control onClick={() => addRow({ [field.id]: selectedKey })}><Plus size={16} /> Новая запись</button>}
      </div>
      {notice && <p className="calendar-move-notice" role="status">{notice}</p>}
      {hiddenCreated && <p ref={revealNotice} className="calendar-move-notice" role="status" data-export-control>
        Запись создана, но скрыта настройками текущей выборки.{' '}
        <button type="button" className="button ghost small" onClick={() => openPage(revealPageId)}>Открыть запись</button>
      </p>}
      {datedRows.length ? <ul className="record-list calendar-records">{datedRows.map(row => agendaRecord(row))}</ul>
        : <p className="layout-empty">На эту дату записей нет.</p>}
    </section>
    {!!undatedRows.length && <details className="calendar-agenda">
      <summary>Без даты ({undatedRows.length})</summary>
      <ul className="record-list calendar-records">{undatedRows.map(row => agendaRecord(row, true))}</ul>
    </details>}
  </div>
}
