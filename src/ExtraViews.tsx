import { computedKinds } from './fieldValues'
import { Timeline } from './TimelineView'
import { ViewProperties } from './ViewProperties'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { circleMarker, featureGroup, map, tileLayer, type LatLngTuple } from 'leaflet'
import 'leaflet/dist/leaflet.css'
import { ImageAsset, PageCoverPreview } from './PageMedia'
import { itemIcon } from './IconPicker'
import { titleOf, type Cell, type Field, type Page, type Row, type TableView } from './model'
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
  groupField?: Field
  updateView: (patch: Partial<TableView>) => void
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

function Cards({ rows, pages, fields, view, scope, openPage, fieldValue, recordActions }: Props) {
  const gallery = view.layout === 'gallery'
  const showCover = gallery && view.cardPreview !== 'none' && rows.some(row => !!pages.get(row.pageId)?.cover)
  return <div className={'view-cards view-cards-' + view.layout} data-card-size={gallery ? view.galleryCardSize ?? 'medium' : undefined} data-wrap={view.wrapContent !== false}>{rows.map(row => {
    const page = pages.get(row.pageId)
    const { image, text } = gallery ? { image: '', text: '' } : preview(page, true)
    const Icon = itemIcon(page?.icon)
    return <article className="view-record" key={row.id} data-export-record={row.pageId}
      onClick={event => {
        if (event.target instanceof Element && !event.target.closest('button,a,input,select,textarea,label,[popover]')) openPage(row.pageId)
      }} data-orientation={view.cardOrientation ?? 'landscape'} data-fit={!!view.fitCardImage}>
      <div className="card-record-actions">{recordActions(row)}</div>
      {showCover && <div className="gallery-preview">{page?.cover ? <PageCoverPreview value={page.cover} position={page.coverPosition}/> : <span className="gallery-empty-cover">Без обложки</span>}</div>}
      <button className="view-record-title" onClick={() => openPage(row.pageId)}>
        {view.showIcons !== false && <Icon size={16} aria-hidden="true" />} {titleOf(page)}
      </button>
      {!!image && <ImageAsset key={image} source={image} scope={scope} className="view-cover" lazy placeholder={false} />}
      {text && <p className="feed-excerpt">{text}</p>}
      <ViewProperties row={row} fields={fields} value={fieldValue} names={view.showPropertyNames ?? !gallery}/>
    </article>
  })}</div>
}

function Chart({ rows, displayField, view, fieldValue, fields }: Pick<Props, 'rows' | 'displayField' | 'view' | 'fieldValue' | 'fields'>) {
  const totals = new Map<string, number>()
  const metricField = fields.find(field => field.id === view.metricFieldId)
  for (const row of rows) {
    const value = displayField && fieldValue(row, displayField)
    const group = displayField ? String(value ?? '') || 'Пусто' : 'Все записи'
    const metric = view.metricFieldId ? Number(metricField ? fieldValue(row, metricField) : row.cells[view.metricFieldId] ?? 0) : 1
    totals.set(group, (totals.get(group) ?? 0) + (Number.isFinite(metric) ? metric : 0))
  }
  const max = [...totals.values()].reduce((max, value) => Math.max(max, Math.abs(value)), 1)
  return <div className="view-chart-wrap"><p className="view-chart-caption">{view.metricFieldId ? 'Сумма' + (metricField ? ' · ' + metricField.name : '') : 'Количество записей'}{displayField && ' — ' + displayField.name}</p>
  <ol className="view-chart" aria-label="Диаграмма по записям">
    {Array.from(totals, ([label, value]) => <li key={label}>
      <span>{label}</span><div className="chart-track" aria-hidden="true"><div className={value < 0 ? 'negative' : undefined}
        style={{ width: Math.abs(value) / max * 100 + '%' }} /></div>
      <strong>{new Intl.NumberFormat('ru', { maximumFractionDigits: 2 }).format(value)}</strong>
    </li>)}
  </ol></div>
}

function MapView({ rows, pages, displayField, openPage }: Props) {
  const host = useRef<HTMLDivElement>(null)
  const open = useRef(openPage)
  open.current = openPage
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
      const marker = circleMarker(coordinates as LatLngTuple, { radius: 8, color: '#6746ba' }).bindTooltip(title)
        .on('click', () => open.current(row.pageId)).addTo(markers)
      marker.getElement()?.setAttribute('data-record-menu', row.pageId)
    }
    const bounds = markers.getBounds()
    if (bounds.isValid()) instance.fitBounds(bounds, { padding: [30, 30], maxZoom: 13 })
    const observer = new ResizeObserver(() => instance.invalidateSize({ pan: false, debounceMoveend: true }))
    observer.observe(host.current)
    return () => { observer.disconnect(); instance.remove() }
  }, [rows, pages, displayField?.id])
  return <>
    <div className="database-map" ref={host} aria-label="Карта записей" />
    <p className="map-view-hint">Координаты из поля «{displayField?.name}» (широта, долгота).</p>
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
      <section className="dashboard-summary"><h3>Записей в этом виде</h3><strong>{rows.length}</strong></section>
      {!!rows.length && <section className="dashboard-chart"><h3>Распределение</h3><Chart {...props} /></section>}
      {views.some(item => item.id !== view.id) && <section className="dashboard-views"><h3>Виды базы</h3>{views.filter(item => item.id !== view.id).map(item => {
        const { icon: Icon, name } = layouts[item.layout ?? 'table']
        return <button className="view-menu-item" key={item.id} onClick={() => selectView(item.id)}><Icon size={16} aria-hidden="true"/>{item.name || name}</button>
      })}</section>}
    </div>
    case 'timeline': return displayField ? <Timeline rows={rows} pages={props.pages} field={displayField} groupField={props.groupField} view={view} openPage={props.openPage} updateView={props.updateView} /> : <p className="layout-empty">Добавьте поле даты в настройках полей.</p>
    case 'map': return displayField ? <MapView {...props} /> : <p className="layout-empty">Добавьте поле «Координаты» в настройках полей.</p>
    case 'form': return <EntryForm {...props} />
    default: return null
  }
}
