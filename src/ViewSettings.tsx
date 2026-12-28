import { IconPicker, itemIcon } from './IconPicker'
import { SettingsSelect } from './SettingsSelect'
import { DismissibleDialog } from './DismissibleDialog'
import { ArrowDownWideNarrow, Eye, Layers, ListTree, ListFilter, Settings2, CalendarDays, ChartNoAxesColumn, Columns3, GalleryHorizontal, LayoutDashboard, List, Map, Newspaper, Rows3, SquarePen, Table2, X } from 'lucide-react'
import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import type { Field, TableView, ViewLayout } from './model'

export const layouts = {
  table: { name: 'Таблица', icon: Table2 }, board: { name: 'Доска', icon: Columns3 },
  gallery: { name: 'Галерея', icon: GalleryHorizontal }, list: { name: 'Список', icon: List },
  chart: { name: 'Диаграмма', icon: ChartNoAxesColumn }, dashboard: { name: 'Дашборд', icon: LayoutDashboard },
  timeline: { name: 'Таймлайн', icon: Rows3 }, feed: { name: 'Лента', icon: Newspaper },
  map: { name: 'Карта', icon: Map }, calendar: { name: 'Календарь', icon: CalendarDays },
  form: { name: 'Форма', icon: SquarePen },
}

export function viewIcon(view: TableView) {
  return view.icon && !view.icon.startsWith('image:') ? itemIcon(view.icon, 'table') : layouts[view.layout ?? 'table'].icon
}

export function LayoutChoices({ value, choose }: { value?: ViewLayout; choose: (value: ViewLayout) => void }) {
  return <div className="layout-choices">{(Object.keys(layouts) as ViewLayout[]).map(kind => {
    const { name, icon: Icon } = layouts[kind]
    return <button type="button" key={kind} aria-pressed={value === undefined ? undefined : value === kind} onClick={() => choose(kind)}>
      <Icon size={18} aria-hidden="true" />{name}
    </button>
  })}</div>
}

export function ViewSettings({ view, fields, candidates, resolvedDisplayId, update, close, propertyPanel, filterPanel, sortPanel, duplicate, remove, filterCount, sortCount, focusName, groupPanel, copyLink, initialTab = 'view' }: {
  view: TableView
  initialTab?: 'view' | 'filter' | 'fields'
  fields: Field[]
  candidates: Field[]
  resolvedDisplayId?: string
  update: (settings: Partial<Omit<TableView, 'id'>>) => void
  close: () => void
  propertyPanel: ReactNode
  filterPanel: ReactNode
  sortPanel: ReactNode
  duplicate: () => void
  remove?: () => void
  filterCount: number
  sortCount: number
  focusName: boolean
  groupPanel?: (secondary: boolean) => ReactNode
  copyLink?: () => void
}) {
  const layout = view.layout ?? 'table'
  const [active, setActive] = useState<'view' | 'fields' | 'filter' | 'sort' | 'group' | 'subitems' | 'subgroup'>(initialTab)
  const sections = [
    { id: 'view', name: 'Вид', icon: Settings2, count: 0 },
    { id: 'fields', name: 'Поля', icon: Eye, count: 0 },
    { id: 'filter', name: 'Фильтр', icon: ListFilter, count: filterCount },
    { id: 'sort', name: 'Сортировка', icon: ArrowDownWideNarrow, count: sortCount },
    ...(['table','timeline'].includes(layout) ? [{ id: 'group', name: 'Группы', icon: Columns3, count: 0 }] as const : []),
    ...(layout === 'board' ? [
      { id: 'group', name: 'Группы', icon: Columns3, count: 0 },
      { id: 'subitems', name: 'Подпункты', icon: ListTree, count: 0 },
      { id: 'subgroup', name: 'Подгруппы', icon: Layers, count: 0 },
    ] as const : []),
  ] as const
  const dialog = useRef<HTMLDialogElement>(null)
  useLayoutEffect(() => {
    dialog.current?.showModal()
  }, [])

  return <DismissibleDialog ref={dialog} className="view-settings-dialog" aria-labelledby="view-settings-title" onClose={close}>
    <div className="view-settings-panel">
    <header className="settings-header">
      <h2 id="view-settings-title">Настройки представления</h2>
      <button type="button" className="icon-button" aria-label="Закрыть настройки" onClick={() => dialog.current?.close()}><X size={19} /></button>
    </header>
    <nav className="view-config-tabs" aria-label="Разделы настроек">
      {sections.map(({ id, name, icon: Icon, count }) => <button key={id} type="button" aria-label={name} title={name} aria-pressed={active === id}
        onClick={() => setActive(id)}><Icon size={15} aria-hidden="true" /><span>{name}</span>{count ? <small>{count}</small> : null}</button>)}
    </nav>
    {active === 'view' && <>
      <div className="view-name-settings">
        <div className="view-name-icon">
          <div className="view-name-icon-control">
            <IconPicker anchored value={view.icon?.startsWith('image:') ? undefined : view.icon} fallback="table" defaultIcon={layouts[layout].icon}
              allowImage={false} size={18} label="Изменить иконку вида" onChange={icon => update({ icon })} onReset={() => update({ icon: undefined })} />
          </div>
        </div>
        <label className="view-name">Название представления<input value={view.name} autoFocus={focusName} maxLength={60}
          onChange={event => update({ name: event.target.value })} /></label>
      </div>
      <section className="view-display-settings" aria-label="Основные настройки">
        <h3>Отображение</h3>
        <label className="settings-line">Тип вида<SettingsSelect label="Тип вида" icons={Object.fromEntries(Object.entries(layouts).map(([id, { icon: Icon }]) => [id, <Icon size={15} aria-hidden="true"/>]))} value={layout} onChange={event => update({
          layout: event.target.value as ViewLayout, displayFieldId: undefined, endFieldId: undefined,
        })}>{Object.entries(layouts).map(([id, option]) => <option value={id} key={id}>{option.name}</option>)}</SettingsSelect></label>
        <label className="view-check"><input type="checkbox" role="switch" checked={view.showSourceTitle !== false}
          onChange={event => update({ showSourceTitle: event.target.checked })} /> Название базы данных</label>
        {['table', 'board', 'gallery', 'list', 'feed'].includes(layout) && <label className="view-check"><input type="checkbox" role="switch"
          checked={layout === 'table' ? !!view.wrapContent : view.wrapContent !== false}
          onChange={event => update({ wrapContent: event.target.checked })} /> Автовысота строк</label>}
        {layout === 'table' && <>
          <label className="view-check"><input type="checkbox" role="switch" checked={view.showRowNumbers === true}
            onChange={event => update({ showRowNumbers: event.target.checked })} /> Номера строк</label>
          <label className="view-check"><input type="checkbox" role="switch" checked={view.verticalLines !== false}
            onChange={event => update({ verticalLines: event.target.checked })} /> Вертикальные линии</label>
        </>}
        {['table', 'board', 'list', 'gallery', 'feed'].includes(layout) &&
          <label className="settings-line">Элементов за загрузку<SettingsSelect label="Элементов за загрузку" value={view.batchSize ?? (layout === 'board' ? 24 : 100)}
            onChange={event => update({ batchSize: Number(event.target.value) })}>
            {(layout === 'board' ? [0, 10, 24, 50, 100] : [0, 10, 25, 50, 100]).map(size =>
              <option key={size} value={size}>{size || 'Безлимитно'}</option>)}
          </SettingsSelect></label>}
        {['table', 'list', 'gallery', 'feed'].includes(layout) && <label className="settings-line">Режим загрузки
          <SettingsSelect value={view.loadMode ?? 'button'} onChange={event => update({ loadMode: event.target.value === 'scroll' ? 'scroll' : 'button' })}>
            <option value="scroll">Прокрутка</option><option value="button">Кнопка «Показать ещё»</option>
          </SettingsSelect>
        </label>}
        {!['form', 'chart', 'dashboard'].includes(layout) && <label className="settings-line">Открывать страницы
          <SettingsSelect value={view.openMode ?? 'page'} onChange={event => update({ openMode: event.target.value as TableView['openMode'] })}>
            <option value="page">На всю страницу</option><option value="side">Справа</option><option value="center">По центру</option>
          </SettingsSelect>
        </label>}
        {['table', 'board', 'calendar', 'list', 'gallery', 'feed', 'timeline'].includes(layout) && <label className="view-check">
          <input type="checkbox" role="switch" checked={view.showIcons !== false}
            onChange={event => update({ showIcons: event.target.checked })} /> Иконки страниц</label>}
      </section>
      {(layout === 'board' || layout === 'gallery') && <section className="view-display-settings" aria-label="Карточки">
        <h3>Карточки</h3>
        <label className="settings-line">Предпросмотр<SettingsSelect label="Предпросмотр" value={view.cardPreview ?? (layout === 'gallery' ? 'cover' : 'none')}
          onChange={event => update({ cardPreview: event.target.value as TableView['cardPreview'] })}>
          <option value="none">Без предпросмотра</option><option value="cover">Обложка страницы</option>
        </SettingsSelect></label>
        <label className="settings-line">Стиль карточки<SettingsSelect label="Стиль карточки" value={view.cardOrientation ?? 'landscape'}
          onChange={event => update({ cardOrientation: event.target.value as TableView['cardOrientation'] })}>
          <option value="landscape">Горизонтальный</option><option value="portrait">Вертикальный</option>
        </SettingsSelect></label>
        <label className="settings-line">Размер карточки
          {layout === 'board' ? <SettingsSelect label="Размер карточки" value={view.boardCardSize ?? 'normal'}
            onChange={event => update({ boardCardSize: event.target.value as TableView['boardCardSize'] })}>
            <option value="compact">Маленький</option><option value="normal">Средний</option><option value="wide">Большой</option>
          </SettingsSelect> : <SettingsSelect label="Размер карточки" value={view.galleryCardSize ?? 'medium'}
            onChange={event => update({ galleryCardSize: event.target.value as TableView['galleryCardSize'] })}>
            <option value="small">Маленький</option><option value="medium">Средний</option><option value="large">Большой</option>
          </SettingsSelect>}
        </label>
        <label className="view-check"><input type="checkbox" role="switch" checked={!!view.fitCardImage}
          onChange={event => update({ fitCardImage: event.target.checked })} /> Вписать изображение</label>
        <label className="view-check"><input type="checkbox" role="switch" checked={!!view.showPropertyNames}
          onChange={event => update({ showPropertyNames: event.target.checked })} /> Имена свойств</label>
      </section>}
      {['list', 'feed'].includes(layout) && <label className="view-check"><input type="checkbox" role="switch" checked={view.showPropertyNames ?? layout === 'feed'}
          onChange={event => update({ showPropertyNames: event.target.checked })} /> Имена свойств</label>}
      {layout !== 'board' && (candidates.length > 0 || ['calendar', 'timeline', 'chart'].includes(layout)) &&
        <section className="view-display-settings" aria-label="Поля и отображение">
          <h3>{layout === 'timeline' ? 'Временная шкала' : 'Данные представления'}</h3>
          {layout === 'timeline' && <label className="settings-line">Масштаб<SettingsSelect label="Масштаб таймлайна" value={view.timelineScale ?? 'auto'}
            onChange={event => update({ timelineScale: event.target.value as TableView['timelineScale'] })}>
            <option value="auto">Авто</option><option value="day">Дни</option><option value="week">Недели</option><option value="month">Месяцы</option>
          </SettingsSelect></label>}
          {layout === 'calendar' && <>
            <label className="settings-line">Период<SettingsSelect label="Период" value={view.calendarSpan ?? 'month'}
              onChange={event => update({ calendarSpan: event.target.value === 'week' ? 'week' : 'month' })}>
              <option value="month">Месяц</option><option value="week">Неделя</option></SettingsSelect></label>
            <label className="view-check"><input type="checkbox" role="switch" checked={!!view.calendarHideWeekends}
              onChange={event => update({ calendarHideWeekends: event.target.checked })} /> Скрыть выходные</label>
            <label className="settings-line">Цвет по полю<SettingsSelect label="Цвет по полю" value={view.calendarColorFieldId ?? 'auto'}
              onChange={event => update({ calendarColorFieldId: event.target.value === 'auto' ? undefined : event.target.value })}>
              <option value="auto">Первое поле выбора</option><option value="">Один цвет</option>
              {fields.filter(field => field.kind === 'select' || field.kind === 'multi-select').map(field => <option key={field.id} value={field.id}>{field.name}</option>)}
            </SettingsSelect></label>
            <label className="view-check"><input type="checkbox" role="switch" checked={!!view.calendarPoints}
              onChange={event => update({ calendarPoints: event.target.checked })} /> Отдельные точки времени</label>
          </>}
          {!!candidates.length && <label className="settings-line">
            {layout === 'calendar' || layout === 'timeline' ? 'Дата начала' : layout === 'chart' || layout === 'dashboard' ? 'Группировать по' : layout === 'map' ? 'Координаты' : 'Основное поле'}
            <SettingsSelect value={view.displayFieldId ?? ''} onChange={event => update({ displayFieldId: event.target.value || undefined })}>
              <option value="">{layout === 'chart' || layout === 'dashboard' ? 'Все записи' : 'Автоматически'}</option>
              {candidates.map(field => <option value={field.id} key={field.id}>{field.name}</option>)}
            </SettingsSelect>
          </label>}
          {(layout === 'timeline' || layout === 'calendar') && <label className="settings-line">Дата окончания
            <SettingsSelect label="Дата окончания" value={view.endFieldId ?? ''} onChange={event => update({ endFieldId: event.target.value })}>
              <option value="">Из диапазона даты начала</option>
              {fields.filter(field => field.kind === 'date' && field.id !== resolvedDisplayId).map(field => <option value={field.id} key={field.id}>{field.name}</option>)}
            </SettingsSelect>
          </label>}
          {['chart','dashboard'].includes(layout) && <label className="settings-line">Показатель
            <SettingsSelect value={view.metricFieldId ?? ''} onChange={event => update({ metricFieldId: event.target.value || undefined })}>
              <option value="">Количество записей</option>
              {fields.filter(field => field.kind === 'number').map(field => <option value={field.id} key={field.id}>Сумма · {field.name}</option>)}
            </SettingsSelect>
          </label>}
        </section>}
      {view.limit !== undefined && <label className="settings-line">Общий лимит записей
        <SettingsSelect value={view.limit} onChange={event => update({ limit: Number(event.target.value) || undefined })}>
          {[...new Set([0, 10, 25, 50, 100, view.limit])].map(limit => <option key={limit} value={limit}>{limit || 'Без лимита'}</option>)}
        </SettingsSelect></label>}
    <div className="view-settings-actions">
      {copyLink && <button type="button" className="button ghost small" onClick={copyLink}>Копировать ссылку</button>}
      <button type="button" className="button ghost small" onClick={duplicate}>Дублировать вид</button>
      {remove && <button type="button" className="button ghost small danger-text" onClick={remove}>Удалить вид</button>}
    </div>
    </>}
    {active === 'fields' && propertyPanel}
    {active === 'filter' && <div className="view-panel-rules"><label className="settings-line">Фильтр включён
      <input type="checkbox" role="switch" checked={view.filtersEnabled !== false} onChange={event => update({ filtersEnabled: event.target.checked })} />
    </label>{filterPanel}</div>}
    {active === 'sort' && <div className="view-panel-rules"><label className="settings-line">Сортировка включена
      <input type="checkbox" role="switch" checked={view.sortsEnabled !== false} onChange={event => update({ sortsEnabled: event.target.checked })} />
    </label>{sortPanel}</div>}
    {active === 'group' && groupPanel && groupPanel(false)}
    {active === 'subgroup' && groupPanel && groupPanel(true)}
    {active === 'subitems' && <label className="settings-line">Показывать подпункты в карточках
      <input type="checkbox" role="switch" checked={!!view.showSubitems} onChange={event => update({ showSubitems: event.target.checked })} />
    </label>}
    </div>
  </DismissibleDialog>
}
