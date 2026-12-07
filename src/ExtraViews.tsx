import { computedKinds } from './fieldValues'
import { dateCellText, dateInputValue } from './model'
import { formattedNumber } from './fieldValues'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { circleMarker, featureGroup, map, tileLayer, type LatLngTuple } from 'leaflet'
import 'leaflet/dist/leaflet.css'
import { PageCoverPreview } from './PageMedia'
import { itemIcon } from './IconPicker'
import { titleOf, type Cell, type Field, type Page, type Row, type TableView } from './model'
import { resolveFile } from './storage'
import { layouts } from './ViewSettings'

type Props = {
  view: TableView
  views: TableView[]
  rows: Row[]
  recordActions: (row: Row) => ReactNode
  fieldValue: (row: Row, field: Field) => Cell | undefined
  pages: Map<string, Page>
  fields: Field[]
  displayField?: Field
  scope: string
  openPage: (id: string) => void
  selectView: (id: string) => void
  submit: (title: string, cells: Record<string, Cell>) => void
  renderField: (field: Field, value: Cell | undefined, change: (value: Cell) => void) => ReactNode
}

function preview(page: Page | undefined, includeText: boolean) {
  let text = ''
  let image = ''
  function visit(blocks: Page['blocks']) {
    for (const block of blocks) {
      if (!image && block.type === 'image') {
        const props = block.props as { url?: string } | undefined
        image = props?.url ?? ''
      }
      if (includeText && text.length < 420 && typeof block.content === 'string') text += block.content + ' '
      else if (includeText && text.length < 420 && Array.isArray(block.content)) {
        for (const inline of block.content) {
          if (typeof inline === 'string') text += inline
          else if ('text' in inline && typeof inline.text === 'string') text += inline.text
        }
        text += ' '
      }
      if (block.children) visit(block.children)
      if (image && (!includeText || text.length >= 420)) return
    }
  }
  visit(page?.blocks ?? [])
  return { text: text.trim().slice(0, 420), image }
}

function Cover({ value, scope }: { value: string; scope: string }) {
  const [url, setUrl] = useState('')
  useEffect(() => {
    let active = true
    if (value) void resolveFile(scope, value).then(result => { if (active) setUrl(result) }).catch(() => {})
    return () => { active = false }
  }, [scope, value])
  return url ? <img className="view-cover" src={url} alt="" loading="lazy" onError={() => setUrl('')} /> : null
}

function Cards({ rows, pages, fields, view, scope, openPage, fieldValue, recordActions }: Props) {
  const gallery = view.layout === 'gallery'
  return <div className={'view-cards view-cards-' + view.layout} data-card-size={gallery ? view.galleryCardSize ?? 'medium' : undefined} data-wrap={view.wrapContent !== false}>{rows.map(row => {
    const page = pages.get(row.pageId)
    const { image, text } = gallery ? { image: '', text: '' } : preview(page, true)
    const showCover = gallery && view.cardPreview !== 'none'
    const Icon = itemIcon(page?.icon)
    return <article className="view-record" key={row.id} data-export-record={row.pageId}
      onClick={event => {
        if (event.target instanceof Element && !event.target.closest('button,a,input,select,textarea,label,[popover]')) openPage(row.pageId)
      }} data-orientation={view.cardOrientation ?? 'landscape'} data-fit={!!view.fitCardImage}>
      <div className="card-record-actions">{recordActions(row)}</div>
      {showCover && <div className="gallery-preview">{page?.cover && <PageCoverPreview value={page.cover} position={page.coverPosition}/>}</div>}
      {!!image && <Cover key={image} value={image} scope={scope} />}
      <button className="view-record-title" onClick={() => openPage(row.pageId)}>
        {view.showIcons !== false && <Icon size={16} aria-hidden="true" />} {titleOf(page)}
      </button>
      {text && <p>{text}</p>}
      {(!gallery || view.showPropertyNames) && <dl>{fields.flatMap(field => {
        const value = fieldValue(row, field)
        if (value === '' || value === undefined || Array.isArray(value) && !value.length) return []
        return [<div key={field.id}><dt>{field.name}</dt><dd>{field.kind === 'date' ? dateCellText(value, field.showTime, field.dateFormat)
          : Array.isArray(value) ? value.join(', ') : typeof value === 'number' ? formattedNumber(value, field) : String(value)}</dd></div>]
      })}</dl>}
    </article>
  })}</div>
}

function Chart({ rows, displayField, view }: Pick<Props, 'rows' | 'displayField' | 'view'>) {
  const totals = new Map<string, number>()
  for (const row of rows) {
    const value = displayField && row.cells[displayField.id]
    const group = displayField ? String(value ?? '') || 'Пусто' : 'Все записи'
    const metric = view.metricFieldId ? Number(row.cells[view.metricFieldId] ?? 0) : 1
    totals.set(group, (totals.get(group) ?? 0) + metric)
  }
  const max = Math.max(1, ...Array.from(totals.values(), Math.abs))
  return <ol className="view-chart" aria-label="Диаграмма по записям">
    {Array.from(totals, ([label, value]) => <li key={label}>
      <span>{label}</span><div className="chart-track" aria-hidden="true"><div className={value < 0 ? 'negative' : undefined}
        style={{ width: Math.abs(value) / max * 100 + '%' }} /></div>
      <strong>{new Intl.NumberFormat('ru', { maximumFractionDigits: 2 }).format(value)}</strong>
    </li>)}
  </ol>
}

const day = 86_400_000
const dateLabel = new Intl.DateTimeFormat('ru', { dateStyle: 'medium', timeZone: 'UTC' })
function parseDay(input: Cell | undefined) {
  const day = dateInputValue(input)
  if (!day) return null
  const value = Date.parse(day + 'T00:00:00Z')
  return Number.isFinite(value) ? value : null
}

function Timeline({ rows, pages, displayField, view, openPage }: Props) {
  const entries = rows.flatMap(row => {
    const start = parseDay(row.cells[displayField?.id ?? ''])
    if (start === null) return []
    const end = parseDay(row.cells[view.endFieldId ?? ''])
    return [{ row, start, end: Math.max(start, end ?? start) }]
  })
  if (!entries.length) return <p className="layout-empty">Заполните даты в записях, чтобы построить таймлайн.</p>
  const start = Math.min(...entries.map(item => item.start))
  const end = Math.max(...entries.map(item => item.end)) + day
  return <div className="view-timeline">
    <div className="timeline-range"><time>{dateLabel.format(start)}</time><time>{dateLabel.format(end - day)}</time></div>
    {entries.map(item => <div className="timeline-entry" key={item.row.id} onClick={event => {
      if (event.target instanceof Element && !event.target.closest('button,a,input,select,textarea')) openPage(item.row.pageId)
    }}>
      <button className="view-record-title" data-export-record={item.row.pageId} onClick={() => openPage(item.row.pageId)}>{titleOf(pages.get(item.row.pageId))}</button>
      <div className="timeline-track" title={dateLabel.formatRange(item.start, item.end)}>
        <span style={{ left: (item.start - start) / (end - start) * 100 + '%', width: (item.end - item.start + day) / (end - start) * 100 + '%' }} />
      </div>
      <small>{dateLabel.formatRange(item.start, item.end)}</small>
    </div>)}
  </div>
}

function MapView({ rows, pages, displayField, openPage }: Props) {
  const host = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!host.current) return
    const instance = map(host.current, { scrollWheelZoom: false }).setView([0, 0], 2)
    tileLayer(import.meta.env.VITE_MAP_TILE_URL || 'https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19, attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
    }).addTo(instance)
    const markers = featureGroup().addTo(instance)
    for (const row of rows) {
      const value = String(row.cells[displayField?.id ?? ''] ?? '')
      const parts = value.split(',').map(part => part.trim())
      const coordinates = parts.map(Number)
      if (parts.length !== 2 || parts.some(part => !part) || coordinates.some(part => !Number.isFinite(part))
        || Math.abs(coordinates[0]) > 90 || Math.abs(coordinates[1]) > 180) continue
      const title = document.createElement('span')
      title.textContent = titleOf(pages.get(row.pageId))
      circleMarker(coordinates as LatLngTuple, { radius: 8, color: '#6746ba' }).bindTooltip(title)
        .on('click', () => openPage(row.pageId)).addTo(markers)
    }
    const bounds = markers.getBounds()
    if (bounds.isValid()) instance.fitBounds(bounds, { padding: [30, 30], maxZoom: 13 })
    return () => { instance.remove() }
  }, [rows, pages, displayField, openPage])
  return <>
    <div className="database-map" ref={host} aria-label="Карта записей" />
    <p className="layout-empty">Точки берутся из поля «{displayField?.name}». Введите широту и долготу через запятую.</p>
  </>
}

function EntryForm({ fields, submit, renderField }: Props) {
  const [title, setTitle] = useState('')
  const [cells, setCells] = useState<Record<string, Cell>>({})
  const [sent, setSent] = useState(false)
  return <form className="view-entry-form" onSubmit={event => {
    event.preventDefault()
    if (!title.trim()) return
    submit(title.trim(), cells)
    setTitle('')
    setCells({})
    setSent(true)
  }}>
    <label>Название<input required value={title} onChange={event => { setTitle(event.target.value); setSent(false) }} /></label>
    {fields.filter(field => !computedKinds.has(field.kind) && field.kind !== 'button' && field.kind !== 'relation').map(field => <label key={field.id}>{field.name}{renderField(field, cells[field.id], value =>
      setCells(previous => ({ ...previous, [field.id]: value })))}</label>)}
    <button className="button primary small">Создать запись</button>
    {sent && <p role="status">Запись добавлена в базу.</p>}
  </form>
}

export function ExtraViews(props: Props) {
  const { rows, views, view, selectView, displayField } = props
  switch (view.layout) {
    case 'gallery':
    case 'feed': return rows.length ? <Cards {...props} /> : <p className="layout-empty">Нет записей для показа.</p>
    case 'chart': return rows.length ? <Chart {...props} /> : <p className="layout-empty">Нет данных для диаграммы.</p>
    case 'dashboard': return <div className="view-dashboard">
      <section><h3>Записей в этом виде</h3><strong>{rows.length}</strong></section>
      {!!rows.length && <section><h3>Распределение</h3><Chart {...props} /></section>}
      <section><h3>Виды базы</h3>{views.filter(item => item.id !== view.id).map(item =>
        <button className="button secondary small" key={item.id} onClick={() => selectView(item.id)}>
          {item.name || layouts[item.layout ?? 'table'].name}
        </button>)}</section>
    </div>
    case 'timeline': return displayField ? <Timeline {...props} /> : <p className="layout-empty">Добавьте поле даты в настройках полей.</p>
    case 'map': return displayField ? <MapView {...props} /> : <p className="layout-empty">Добавьте поле «Координаты» в настройках полей.</p>
    case 'form': return <EntryForm {...props} />
    default: return null
  }
}
