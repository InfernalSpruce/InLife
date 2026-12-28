import { DatabaseAI } from './DatabaseAI'
import { hasChatGPT } from './ChatGPTDialog'
import { periodBounds } from './calendarDates'
import { useLocalDay } from './useLocalDay'
import { SettingsSelect } from './SettingsSelect'
import { calculateColumn, calculationChoices } from './columnCalculations'
import { useRecordSelection } from './recordSelection'
import { useMediaQuery } from '@mantine/hooks'
import { BulkRecordEditor } from './BulkRecordEditor'
import { canBatchEdit, makeRecordBatch, type RecordBatch } from './recordBatch'
import { RecordActions, type RecordAction } from './RecordActions'
import { ComputedCell, FilesCell, NumberCell, RelationCell } from './FieldCells'
import { computedKinds, fieldDisplayValue, formattedNumber, recordFieldValue, type FieldContext } from './fieldValues'
import { normalizeSearch } from './workspaceSearch'
import { NewField, type FieldAction } from './NewField'
import { GroupLabel } from './GroupLabel'
import { boardGroups, rowsInVisibleGroups } from './boardGroups'
import { ChoiceCell, DateCell, type OptionActions } from './CellPickers'
import { BoardGroupSettings } from './BoardGroupSettings'
import { DatabaseFields } from './DatabaseFields'
import { operatorsFor, compareCells, filterPlan, filterRules, matchesFilter, matchesFilterPlan, ruleFieldKind, sortRules } from './databaseRules'
import { FilterRules, SortRules } from './ViewRules'
import { ResizeGrip } from './ResizeGrip'
import { Fragment, useDeferredValue, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { ChevronRight, ExternalLink, MessageSquareText, SlidersHorizontal, Plus, Search, Table2, X } from 'lucide-react'
import { DateCalendar, RecordList, StatusBoard } from './DatabaseLayouts'
import { DEFAULT_TABLE_VIEW, fieldFallback, isChoice, dateCellText, dateEndValue, dateInputValue, optionColor, statusOptions, titleOf, type Cell, type ColumnCalculation, type Database, type Field, type FieldKind, type Page, type Row, type TableView, type ViewLayout, type RecordTemplate } from './model'

import { itemIcon } from './IconPicker'
import { ViewTabs } from './ViewTabs'
import { downloadViewCsv } from './viewCsv'
import { RecordTemplates, type TemplateChange } from './RecordTemplates'

import { LayoutChoices, layouts, ViewSettings } from './ViewSettings'
import { ExtraViews } from './ExtraViews'

export function EditableCell({ field, value, update, wrap, options, context, scope }: { field: Field; value?: Cell; update: (value: Cell) => void; wrap?: boolean; options?: OptionActions; context?: FieldContext; scope?: string }) {
  if (computedKinds.has(field.kind) || field.kind === 'button') return <ComputedCell field={field} context={context}/>
  if (field.kind === 'relation') return <RelationCell field={field} value={value} context={context} update={update}/>
  if (field.kind === 'files') return <FilesCell field={field} value={value} scope={context?.scope ?? scope} update={update}/>
  if (isChoice(field.kind)) return <ChoiceCell field={field} value={value} update={update} options={options} />
  if (field.kind === 'date') return <DateCell field={field} value={value} update={update} />
  if (field.kind === 'number') return <NumberCell field={field} value={value} update={update}/>
  if (field.kind === 'checkbox') {
    return <input type="checkbox" aria-label={field.name} checked={value === true} onChange={event => update(event.target.checked)} />
  }
  if ((field.wrapText ?? wrap) && field.kind === 'text') {
    return <textarea className="wrapped-cell" aria-label={field.name} title={field.description} rows={1} placeholder={field.placeholder}
      value={String(value ?? '')} onChange={event => update(event.target.value)} />
  }
  const address = String(value ?? '').trim()
  const safeLink = field.kind === 'url' && /^https?:\/\//i.test(address) ? address
    : field.kind === 'email' && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address) ? 'mailto:' + encodeURIComponent(address).replace('%40', '@')
    : field.kind === 'phone' && /^[+\d\s().-]+$/.test(address) ? 'tel:' + address.replace(/[^+\d]/g, '') : undefined
  const input = <input aria-label={field.name} title={field.description} type={field.kind === 'phone' ? 'tel' : ['url', 'email'].includes(field.kind) ? field.kind : 'text'} value={String(value ?? '')} placeholder={field.placeholder || (field.kind === 'place' ? '55.7558, 37.6176' : '—')}
    onChange={event => update(event.target.value)} />
  return safeLink ? <div className="field-address">{input}<a href={safeLink} aria-label={'Открыть «' + field.name + '»'}
    target={field.kind === 'url' ? '_blank' : undefined} rel="noreferrer noopener"><ExternalLink size={14}/></a></div> : input
}

type Props = {
  database: Database
  exportMode?: 'current' | 'full'
  databases: Database[]
  pages: Map<string, Page>
  hiddenPageIds?: ReadonlySet<string>
  openPage: (id: string, mode: TableView['openMode'], hiddenFields: string[]) => void
  rename: (name: string) => void
  updateViews: (update: (views?: TableView[]) => TableView[]) => void
  viewId?: string
  selectView: (id: string) => void
  copyView: (id: string) => void
  canCopyView?: (id: string) => boolean
  allowCsv?: boolean
  changeTemplates?: TemplateChange
  templateTheme?: 'light' | 'dark'
  scope: string
  addRow: (cells?: Record<string, Cell>, title?: string, template?: RecordTemplate, parentRowId?: string, afterRowId?: string) => string
  renameRow: (pageId: string, title: string) => void
  updateTitleIcon: (icon: string) => void
  updateTitleName: (name: string) => void
  addField: (name: string, kind: FieldKind, sourceId?: string) => string
  recordAction: (row: Row, action: RecordAction) => void
  trashRecords: (pageIds: string[]) => void
  duplicateRecords: (pageIds: string[]) => void
  allowsRecordAction?: (row: Row, action: RecordAction) => boolean
  deleteField: (id: string) => void
  optionActions: OptionActions
  removeOption: (fieldId: string, option: string) => void
  updateField: (id: string, update: (field: Field) => Field) => void
  updateCell: (row: Row, field: Field, value: Cell) => void
  moveRow: (row: Row, cells: Record<string, Cell>) => void
  commitBatch?: (batch: RecordBatch, undo?: boolean) => RecordBatch['changes']
}

export function DatabaseTable({ database, exportMode, databases, pages, hiddenPageIds, openPage: navigate, rename, updateViews, viewId, selectView, copyView, canCopyView, allowCsv = true, changeTemplates, templateTheme = 'light', scope, addRow, renameRow, updateTitleIcon, updateTitleName, addField, deleteField, recordAction, trashRecords, duplicateRecords, allowsRecordAction, updateField, removeOption, optionActions, updateCell, moveRow, commitBatch }: Props) {
  const [settings, setSettings] = useState(false)
  const [aiOpen,setAiOpen] = useState(false)
  const [aiNotice,setAiNotice] = useState('')
  const [settingsTab, setSettingsTab] = useState<'view' | 'filter' | 'fields'>('view')
  const [settingsField, setSettingsField] = useState<string>()
  const [attachment, setAttachment] = useState<{ beside: string; side: 'left' | 'right' }>()
  const table = useRef<HTMLTableElement>(null)
  const [stickyOffset, setStickyOffset] = useState<Record<string, number>>({})
  const [newView, setNewView] = useState(false)
  const layoutPicker = useRef<HTMLDetailsElement>(null)
  const settingsButton = useRef<HTMLButtonElement>(null)
  const settingsAnchor = useRef<HTMLButtonElement>(null)
  function openSettings(anchor: HTMLButtonElement) {
    settingsAnchor.current = anchor
    setNewView(false)
    setSettingsTab('view')
    setSettingsField(undefined)
    setSettings(true)
  }
  const [query, setQuery] = useState('')
  const deferredQuery = useDeferredValue(query)
  const searchInput = useRef<HTMLInputElement>(null)
  const [resizing, setResizing] = useState<{ id: string; width: number } | null>(null)
  const [picked, setPicked] = useState<Set<string>>(new Set())
  const compactRows = useMediaQuery('(max-width: 720px), (hover: none)', false, { getInitialValueInEffect: false })
  const selection = useRecordSelection(picked, setPicked)
  const rangeStart = useRef<string | undefined>(undefined)
  const bulkButton = useRef<HTMLButtonElement>(null)
  const [bulkTargets, setBulkTargets] = useState<string[]>()
  const [bulkNotice, setBulkNotice] = useState<{ text: string; undo?: RecordBatch }>()
  const [recordMenu, setRecordMenu] = useState<{ pageId: string; point: { x: number; y: number }; key: number }>()
  const [rowTools, setRowTools] = useState<{ pageId: string; top: number }>()
  const [draftPage, setDraftPage] = useState('')
  const rowOpenTimer = useRef<number | undefined>(undefined)
  useEffect(() => () => window.clearTimeout(rowOpenTimer.current), [])
  const [shownByView, setShownByView] = useState<Record<string, number>>({})

  const available = (items?: TableView[]) => items?.length ? items : [DEFAULT_TABLE_VIEW]
  const views = available(database.views)
  const savedView = views.find(item => item.id === viewId) ?? views[0] ?? DEFAULT_TABLE_VIEW
  const view = exportMode === 'full' ? {
    ...savedView,
    boardGroup: savedView.boardGroup && { ...savedView.boardGroup, hiddenKeys: [], collapsedKeys: [] },
    boardSubgroup: savedView.boardSubgroup && { ...savedView.boardSubgroup, hiddenKeys: [] },
  } : savedView
  const defaultTemplate = changeTemplates ? database.templates?.find(template => template.id === database.defaultTemplateId) : undefined
  const [calendarReveal, setCalendarReveal] = useState<{view: string; page: string}>()
  function createRow(cells?: Record<string, Cell>, template = defaultTemplate, parentRowId?: string, afterRowId?: string) {
    const id = addRow(cells, undefined, template, parentRowId, afterRowId)
    if (view.layout === 'table' || !view.layout) setDraftPage(id)
    if (view.layout === 'calendar') setCalendarReveal({ view: view.id, page: id })
    return id
  }

  const openPage = (id: string) => navigate(id, view.openMode, view.hiddenFieldIds ?? [])
  const layout = view.layout ?? 'table'
  const aggregates = layout === 'chart' || layout === 'dashboard'
  const candidates = database.fields.filter(field => aggregates
    || ((layout === 'board' || layout === 'table') && (isChoice(field.kind) || ['date', 'checkbox', 'text', 'number'].includes(field.kind)))
    || ((layout === 'calendar' || layout === 'timeline') && field.kind === 'date')
    || (layout === 'map' && field.kind === 'place'))
  const timelineGroupFields = layout === 'timeline' ? database.fields.filter(field => isChoice(field.kind) || ['date', 'checkbox', 'text', 'number'].includes(field.kind)) : []
  const timelineGroup = timelineGroupFields.find(field => field.id === view.boardGroup?.fieldId)
  const tableGroup = layout === 'table' ? candidates.find(field => field.id === view.boardGroup?.fieldId) : undefined
  const boardField = view.boardGroup?.fieldId ?? view.displayFieldId
  const subgroup = layout === 'board' ? candidates.find(field => field.id === view.boardSubgroup?.fieldId && field.id !== boardField) : undefined
  const displayField = candidates.find(field => field.id === (layout === 'board' ? boardField : view.displayFieldId))
    ?? (aggregates ? undefined : layout === 'board' ? candidates.find(field => isChoice(field.kind)) ?? candidates[0] : candidates[0])
  const fieldPositions = new Map(view.fieldOrder?.map((id, index) => [id, index]))
  const orderedFields = fieldPositions.size ? [...database.fields].sort((a, b) =>
    (fieldPositions.get(a.id) ?? fieldPositions.size) - (fieldPositions.get(b.id) ?? fieldPositions.size)) : database.fields
  const visibleFields = orderedFields.filter(field => !view.hiddenFieldIds?.includes(field.id))
  const pinned = view.pinnedFieldIds ?? []
  const primaryField: Field = { id: 'title', name: database.titleFieldName || 'Название', kind: 'text', icon: database.titleIcon }
  const orderedVisible = [...visibleFields].sort((a, b) => Number(pinned.includes(b.id)) - Number(pinned.includes(a.id)))
  const columns = [{ id: 'title', name: database.titleFieldName || 'Название', field: undefined as Field | undefined }, ...orderedVisible.map(field => ({ id: field.id, name: field.name, field }))]
  const stickyOrder = pinned.length ? columns.filter(column => column.id === 'title' || pinned.includes(column.id)).map(column => column.id).join(',') : ''
  useEffect(() => {
    const element = table.current
    if (!element || !stickyOrder) return
    const columns = [...element.querySelectorAll<HTMLElement>('[data-sticky-head]')]
    const measure = () => {
      const offsets: Record<string, number> = {}
      let left = 0
      for (const column of columns) {
        offsets[column.dataset.stickyHead!] = left
        left += column.getBoundingClientRect().width
      }
      setStickyOffset(previous => JSON.stringify(previous) === JSON.stringify(offsets) ? previous : offsets)
    }
    const observer = new ResizeObserver(measure)
    columns.forEach(column => observer.observe(column))
    measure()
    return () => observer.disconnect()
  }, [stickyOrder, layout])
  const sticky = (id: string) => pinned.length && (id === 'title' || pinned.includes(id))
    ? { '--sticky-offset': (stickyOffset[id] ?? 0) + 'px' } as CSSProperties : undefined
  const widthOf = (id: string) => resizing?.id === id ? resizing.width : view.columnWidths?.[id] ?? (id === 'title' ? 250 : 165)
  function resizeColumn(id: string, width: number) {
    setResizing(null)
    if (width !== view.columnWidths?.[id]) patchView(view.id, { columnWidths: { ...view.columnWidths, [id]: width } })
  }
  function fitColumnHeader(id: string, grip: HTMLDivElement) {
    const header = grip.closest('th')
    const name = header?.querySelector<HTMLElement>('.column-field-label')
    const trigger = header?.querySelector<HTMLElement>('.field-menu-trigger')
    if (!name || !trigger) return
    const style = getComputedStyle(trigger)
    const width = name.scrollWidth + parseFloat(style.paddingInlineStart) + parseFloat(style.paddingInlineEnd) + 2
    resizeColumn(id, Math.min(2400, Math.max(90, Math.ceil(width))))
  }
  const endDateField = view.endFieldId ?? (database.id.startsWith('buildin-') && (layout === 'calendar' || layout === 'timeline')
    ? candidates.find(field => field.id !== displayField?.id && /^(время окончания|дата окончания|окончание|end date)$/i.test(field.name.trim()))?.id : undefined)
  const endFieldId = endDateField && endDateField !== displayField?.id ? endDateField : undefined

  function chooseLayout(kind: ViewLayout) {
    const next = { id: crypto.randomUUID(), name: layouts[kind].name, layout: kind }
    updateViews(current => [...available(current), next])
    selectView(next.id)
    setDraftPage('')
    setSettingsTab('view')
    setNewView(true)
    setSettings(true)
  }
  function patchView(id: string, changes: Partial<Omit<TableView, 'id'>>) {
    updateViews(current => available(current).map(item => item.id === id ? { ...item, ...changes } : item))
  }
  function updateView(changes: Partial<Omit<TableView, 'id'>>) { patchView(view.id, changes) }

  function duplicateView(id: string) {
    const source = views.find(item => item.id === id)
    if (!source) return
    const names = new Set(views.map(item => item.name))
    const base = (source.name || layouts[source.layout ?? 'table'].name) + ' — копия'
    let name = base
    for (let index = 2; names.has(name); index++) name = base + ' ' + index
    const copy = { ...structuredClone(source), id: crypto.randomUUID(), name }
    updateViews(current => {
      const items = available(current)
      const index = items.findIndex(item => item.id === id)
      return index < 0 ? items : [...items.slice(0, index + 1), copy, ...items.slice(index + 1)]
    })
    selectView(copy.id)
  }

  function removeView(id: string) {
    const index = views.findIndex(item => item.id === id)
    if (views.length < 2 || index < 0) return
    const next = views[index + 1] ?? views[index - 1]
    updateViews(current => {
      const items = available(current)
      return items.length < 2 ? items : items.filter(item => item.id !== id)
    })
    if (view.id === id) {
      setSettings(false)
      selectView(next.id)
      requestAnimationFrame(() => selection.section.current?.querySelector<HTMLButtonElement>(
        '.view-tab[data-active=true] > .view-tab-label, .view-more[data-active=true]')?.focus({ preventScroll: true }))
    }
  }

  function insertField(name: string, kind: FieldKind, beside?: string, side: 'left' | 'right' = 'right', sourceId?: string) {
    const id = addField(name, kind, sourceId)
    if (beside) {
      const order = orderedFields.map(field => field.id)
      const position = beside === 'title' ? 0 : order.indexOf(beside) + Number(side === 'right')
      order.splice(Math.max(0, position), 0, id)
      updateView({ fieldOrder: order })
    }
    return id
  }
  function fieldAction(action: FieldAction, id: string, draft: { name: string; kind: FieldKind }) {
    if (action === 'asc' || action === 'desc') {
      updateView({ sort: undefined, sortsEnabled: true, sorts: [{ id: crypto.randomUUID(), fieldId: id, direction: action }, ...sorts.filter(rule => rule.fieldId !== id)] })
    } else if (action === 'filter') {
      if (!filters.some(rule => rule.fieldId === id)) updateView({ filter: undefined, filtersEnabled: true,
        filters: [...filters, { id: crypto.randomUUID(), fieldId: id, operator: operatorsFor(ruleFieldKind(database.fields.find(field => field.id === id)) ?? draft.kind)[0], value: '' }] })
      setNewView(false); setSettingsTab('filter'); setSettings(true)
    } else if (action === 'hide') updateView({ hiddenFieldIds: [...new Set([...(view.hiddenFieldIds ?? []), id])] })
    else if (action === 'pin') updateView({ pinnedFieldIds: pinned.includes(id) ? pinned.filter(fieldId => fieldId !== id) : [...pinned, id] })
    else if (action === 'delete') deleteField(id)
    else if (action === 'duplicate') insertField(draft.name + ' — копия', draft.kind, id, 'right', id)
    else {
      setAttachment({ beside: id, side: action })
      setSettings(false)
      requestAnimationFrame(() => table.current?.querySelector<HTMLButtonElement>('.add-column-button')?.click())
    }
  }

  const filters = useMemo(() => filterRules(view), [view.filters, view.filter])
  const sorts = useMemo(() => sortRules(view), [view.sorts, view.sort])
  const fieldsById = useMemo(() => new Map(database.fields.map(field => [field.id, field])), [database.fields])
  const kindOf = (id: string) => id === 'title' ? 'text' as const : ruleFieldKind(fieldsById.get(id))
  const groups = view.filterGroups
  const containsRelativeDate = useMemo(() => {
    const relative = (rule: { operator: string }) => rule.operator === 'relative-date'
    return filters.some(relative) || !!groups?.some(group => group.rules.some(relative))
  }, [filters, groups])
  const today = useLocalDay(layout === 'calendar' || containsRelativeDate)
  const activeFilters = useMemo(() => exportMode === 'full' || view.filtersEnabled === false ? { rules: [], groups: [] }
    : filterPlan(filters, groups ?? [], id => id === 'title' ? 'text' : ruleFieldKind(fieldsById.get(id)), today),
  [exportMode, view.filtersEnabled, filters, groups, fieldsById, today])
  const filterCount = activeFilters.rules.length + activeFilters.groups.reduce((count, group) => count + group.rules.length, 0)
  const activeSorts = useMemo(() => view.sortsEnabled === false ? []
    : sorts.filter(rule => rule.fieldId === 'title' || fieldsById.has(rule.fieldId)), [view.sortsEnabled, sorts, fieldsById])
  const sortByField = new Map(activeSorts.map((rule, index) => [rule.fieldId, { direction: rule.direction, priority: index + 1 }]))
  const context = (row: Row): FieldContext => ({
    row, page: pages.get(row.pageId), fields: database.fields, databases, pages, hiddenPageIds, scope, open: () => openPage(row.pageId),
  })
  const availableRows = useMemo(() => database.rows.filter(row => pages.has(row.pageId)), [database.rows, pages])
  const needle = query.trim() ? normalizeSearch(deferredQuery).trim().replace(/\s+/gu, ' ') : ''
  const rows = useMemo(() => {
    if (!needle && !filterCount && !activeSorts.length) return availableRows
    const title = (row: Row) => titleOf(pages.get(row.pageId))
    const cell = (row: Row, key: string): Cell | undefined => {
      if (key === 'title') return pages.get(row.pageId)?.title
      const field = fieldsById.get(key)
      if (!field) return
      if (!computedKinds.has(field.kind) && !['files','relation'].includes(field.kind)) return row.cells[key]
      const context = { row, page: pages.get(row.pageId), fields: database.fields, databases, pages, hiddenPageIds, scope }
      return computedKinds.has(field.kind) ? recordFieldValue(field, context) : fieldDisplayValue(field, context)
    }
    const includes = (value?: Cell) => value != null && normalizeSearch(String(value)).replace(/\s+/gu, ' ').includes(needle)
    const matchesField = (row: Row, field: Field) => {
      const value = cell(row, field.id)
      if (includes(value)) return true
      if (typeof value === 'boolean') return includes(value ? 'Да' : 'Нет')
      if (field.kind === 'date' || field.kind === 'rollup' && (field.rollupOperation === 'earliest' || field.rollupOperation === 'latest'))
        return includes(dateCellText(value, field.showTime, field.dateFormat))
      if (field.kind === 'number') return includes(formattedNumber(value, field))
      if (field.kind === 'created-at' || field.kind === 'edited-at')
        return includes(fieldDisplayValue(field, { row, page: pages.get(row.pageId), fields: database.fields, databases, pages, hiddenPageIds, scope }))
      return false
    }
    const result = availableRows.filter(row => {
      if (row.pageId === draftPage) return true
      if (needle && !includes(title(row)) && !database.fields.some(field => matchesField(row, field))) return false
      return matchesFilterPlan(activeFilters, view.filterMode,
        rule => matchesFilter(rule, cell(row, rule.fieldId), kindOf(rule.fieldId) ?? 'text'))
    })
    if (!activeSorts.length) return result
    const plans = activeSorts.map(rule => ({ ...rule, kind: kindOf(rule.fieldId) ?? 'text' }))
    const values = new Map(result.map(row => [row, plans.map(rule => cell(row, rule.fieldId))]))
    return result.sort((a, b) => {
      const left = values.get(a)!
      const right = values.get(b)!
      for (let index = 0; index < plans.length; index++) {
        const { kind, direction } = plans[index]
        const comparison = compareCells(left[index], right[index], kind, direction)
        if (comparison) return comparison
      }
      return 0
    })
  }, [availableRows, database.fields, databases, pages, hiddenPageIds, scope, fieldsById, activeFilters, activeSorts, filterCount, draftPage, view.filterMode, needle])

  const limit = exportMode === 'full' ? undefined : view.limit
  const limitedRows = useMemo(() => limit ? rows.slice(0, limit) : rows, [limit, rows])
  const progressive = layout === 'table' || layout === 'list' || layout === 'gallery' || layout === 'feed'
  const batch = view.batchSize ?? 100
  const shown = exportMode !== 'full' && progressive && batch > 0 ? (shownByView[view.id] ?? batch) : limitedRows.length
  const loadMarker = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const marker = loadMarker.current
    if (view.loadMode !== 'scroll' || !marker || shown >= limitedRows.length) return
    const observer = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) setShownByView(previous => ({ ...previous, [view.id]: shown + batch }))
    })
    observer.observe(marker)
    return () => observer.disconnect()
  }, [batch, shown, limitedRows.length, view.id, view.loadMode])
  const displayedRows = shown < limitedRows.length ? limitedRows.slice(0, shown) : limitedRows
  const [calendarDays, setCalendarDays] = useState<Record<string, string>>({})
  const calendarKey = 'inlife-calendar-day/' + scope + '/' + database.id + '/' + view.id + '/' + (displayField?.id ?? '')
  const storedCalendarDay = useMemo(() => {
    try { return dateInputValue(localStorage.getItem(calendarKey) ?? '') } catch { return '' }
  }, [calendarKey])
  const calendarDay = useMemo(() => {
    if (layout !== 'calendar' || !displayField) return today
    if (!exportMode) {
      const cursor = calendarDays[calendarKey] ?? storedCalendarDay
      if (cursor) return cursor
    }
    const [windowStart, windowEnd] = periodBounds(view.calendarSpan === 'week' ? 'this-week' : 'this-month', today)
    let before = '', after = ''
    for (const row of displayedRows) {
      const value = row.cells[displayField.id]
      const start = dateInputValue(value)
      if (!start) continue
      const end = (endFieldId && dateInputValue(row.cells[endFieldId])) || dateEndValue(value) || start
      if (start <= windowEnd && (end > start ? end : start) >= windowStart) return today
      if (start < today && start > before) before = start
      if (start > today && (!after || start < after)) after = start
    }
    return after || before || today
  }, [layout, displayField, today, exportMode, calendarDays, calendarKey, storedCalendarDay, view.calendarSpan, displayedRows, endFieldId])

  function selectCalendarDay(day: string) {
    if (exportMode || !dateInputValue(day)) return
    setCalendarReveal(undefined)
    setCalendarDays(previous => ({ ...previous, [calendarKey]: day }))
    try { localStorage.setItem(calendarKey, day) } catch { /* The current session still keeps the selected day. */ }
  }

  const calendarCells = layout === 'calendar' && displayField ? { [displayField.id]: calendarDay } : undefined
  const draftRow = draftPage && rows.find(row => row.pageId === draftPage)
  const visibleRows = draftRow && !displayedRows.includes(draftRow) ? [...displayedRows, draftRow] : displayedRows
  const groupTableRows = (items: Row[], revealDraft = false) => tableGroup ? boardGroups(items, tableGroup, view.boardGroup).flatMap(group => {
    if (view.boardGroup?.hiddenKeys?.includes(group.key)) {
      return revealDraft && draftRow && group.rows.includes(draftRow) ? [{ ...group, rows: [draftRow] }] : []
    }
    return view.boardGroup?.hideEmpty && !group.rows.length ? [] : [group]
  }) : [{ key: '', label: '', rows: items, value: '' }]
  const tableGroups = groupTableRows(visibleRows, true)
  const collapsedKeys = view.boardGroup?.collapsedKeys
  const collapsed = new Set(tableGroup ? collapsedKeys : undefined)
  const grouping = view.boardGroup
  const allGroups = useMemo(() => tableGroup ? boardGroups(limitedRows, tableGroup, grouping) : [], [limitedRows, tableGroup, grouping])
  const groupCounts = new Map(allGroups.map(group => [group.key, group.rows.length]))
  function setCollapsedGroups(keys: string[]) {
    if (!tableGroup) return
    const next = new Set(keys)
    const shownIds = new Set(tableGroups.filter(group => !next.has(group.key)).flatMap(group => group.rows.map(row => row.pageId)))
    rangeStart.current = undefined
    setPicked(previous => new Set([...previous].filter(id => shownIds.has(id))))
    updateViews(current => available(current).map(item => item.id === view.id
      ? { ...item, boardGroup: { ...item.boardGroup, fieldId: tableGroup.id, collapsedKeys: keys } } : item))
  }
  function toggleGroup(key: string) {
    setCollapsedGroups(collapsed.has(key) ? [...collapsed].filter(item => item !== key) : [...collapsed, key])
  }
  const calculationSettings = view.columnCalculations
  const hiddenGroups = view.boardGroup?.hiddenKeys
  const columnTotals = useMemo(() => {
    const totals = new Map<string, { mode: ColumnCalculation; label: string; value: string }>()
    if (layout !== 'table' || !calculationSettings) return totals
    const records = tableGroup && hiddenGroups?.length ? [...new Map(
      allGroups.filter(group => !hiddenGroups.includes(group.key))
        .flatMap(group => group.rows.map(row => [row.id, row] as const)),
    ).values()] : limitedRows
    for (const [id, mode] of Object.entries(calculationSettings)) {
      const field = fieldsById.get(id)
      if (mode === 'none' || (id !== 'title' && !field)) continue
      const choice = calculationChoices(field?.kind ?? 'text').find(([key]) => key === mode)
      if (!choice) continue
      const value = calculateColumn(mode, records, row => field
        ? recordFieldValue(field, { row, page: pages.get(row.pageId), fields: database.fields, databases, pages, hiddenPageIds, scope })
        : pages.get(row.pageId)?.title)
      totals.set(id, { mode, label: choice[1], value })
    }
    return totals
  }, [layout, calculationSettings, tableGroup, hiddenGroups, limitedRows, allGroups, fieldsById, pages, hiddenPageIds, database.fields, databases, scope])
  const hasVisibleTotals = columns.some(column => columnTotals.has(column.id))
  const visibleIds = new Set(layout === 'table' ? tableGroups.flatMap(group => group.rows
    .filter(row => !collapsed.has(group.key) || row.pageId === draftPage).map(row => row.pageId)) : [])
  const displayedIds = layout === 'table' ? visibleIds : new Set(displayedRows.map(row => row.pageId))
  const selectedIds = [...picked].filter(id => displayedIds.has(id))
  function shownSelection() {
    if (layout === 'table') return selectedIds
    const section = selection.section.current
    const shownIds = new Set([...section?.querySelectorAll<HTMLElement>('[data-export-record]') ?? []]
      .filter(node => node.getClientRects().length && node.closest('.database') === section)
      .map(node => node.dataset.exportRecord))
    return selectedIds.filter(id => shownIds.has(id))
  }
  const [csvStatus, setCsvStatus] = useState('')
  const [csvBusy, setCsvBusy] = useState(false)
  async function exportRecordPages() {
    if (csvBusy) return
    setCsvBusy(true)
    setCsvStatus('Готовим страницы записей…')
    try {
      const { exportFile } = await import('./pageExport')
      const root: Page = { id: crypto.randomUUID(), icon: 'table', title: database.name + ' — страницы записей', parentId: null, databaseIds: [], blocks: [] }
      const records = new Set(database.rows.map(row => row.pageId))
      const included = [...pages.values()].map(page => records.has(page.id) ? { ...page, parentId: root.id } : page)
      const result = await exportFile('md', { schema: 1, pages: [root, ...included], databases }, root, true, scope, undefined, true)
      const link = document.createElement('a')
      const url = URL.createObjectURL(result.blob)
      link.href = url; link.download = result.name; link.click()
      setTimeout(() => URL.revokeObjectURL(url), 30_000)
      setCsvStatus(result.unavailable ? 'Экспорт готов. Недоступных файлов: ' + result.unavailable + '.' : 'Страницы записей скачаны.')
    } catch { setCsvStatus('Не удалось экспортировать страницы записей.') }
    finally { setCsvBusy(false) }
  }
  async function exportRows(selectionOnly = false) {
    if (csvBusy) return
    setCsvBusy(true)
    setCsvStatus('Готовим CSV…')
    const records = (selectionOnly ? tableGroups : groupTableRows(limitedRows)).flatMap(group => group.rows)
    const written = new Set<string>()
    const values: (Cell | undefined)[][] = [[primaryField.name, ...orderedVisible.map(field => field.name)]]
    for (const row of records) {
      if (written.has(row.id) || (selectionOnly && !picked.has(row.pageId))) continue
      written.add(row.id)
      const cellContext = context(row)
      values.push([titleOf(cellContext.page), ...orderedVisible.map(field => field.kind === 'files' ? row.cells[field.id] : fieldDisplayValue(field, cellContext))])
    }
    const files = new Set(orderedVisible.flatMap((field, index) => field.kind === 'files' ? [index + 1] : []))
    try {
      const missed = await downloadViewCsv(database.name + ' — ' + (view.name || layouts[layout].name), values, scope, files)
      setCsvStatus(missed ? 'CSV скачан. Вложения без доступного файла: ' + missed + '.' : 'CSV скачан.')
    } catch { setCsvStatus('Не удалось подготовить CSV.') }
    finally { setCsvBusy(false) }
  }
  const hoveredRow = rowTools && visibleRows.find(row => row.pageId === rowTools.pageId)
  const allPicked = !!visibleIds.size && selectedIds.length === visibleIds.size
  function selectRecord(id: string, checked: boolean, extend: boolean) {
    const order = extend && rangeStart.current ? [...visibleIds] : []
    const from = order.indexOf(rangeStart.current ?? ''), to = order.indexOf(id)
    const range = from >= 0 && to >= 0 ? order.slice(Math.min(from, to), Math.max(from, to) + 1) : [id]
    rangeStart.current = id
    setPicked(previous => {
      const next = new Set(previous)
      for (const item of range) {
        if (checked) next.add(item)
        else next.delete(item)
      }
      return next
    })
  }
  const bulkFields = orderedFields.filter(canBatchEdit)
  function closeBulk() {
    setBulkTargets(undefined)
    requestAnimationFrame(() => bulkButton.current?.focus({ preventScroll: true }))
  }
  useEffect(() => {
    rangeStart.current = undefined
    setPicked(new Set()); setRowTools(undefined); setRecordMenu(undefined)
  }, [view.id, needle])
  useEffect(() => { if (!picked.size) rangeStart.current = undefined }, [picked.size])
  function insertAfter(row: Row) {
    const value = tableGroup && row.cells[tableGroup.id]
    const cells = tableGroup && value !== undefined ? { [tableGroup.id]: value } : undefined
    createRow(cells, defaultTemplate, row.parentRowId, row.id)
  }
  const renderRecordActions = (row: Row, menu?: NonNullable<typeof recordMenu>) => <RecordActions key={menu?.key ?? row.id} point={menu?.point} name={titleOf(pages.get(row.pageId))} selected={picked.has(row.pageId)}
    allows={action => {
      if (action === 'select') return layout !== 'table'
      if (action === 'insert-after') return layout === 'table' && compactRows
      return allowsRecordAction?.(row, action) !== false
    }}
    run={action => {
      if (action === 'duplicate') duplicateRecords([row.pageId])
      else if (action === 'insert-after') insertAfter(row)
      else if (action === 'select') selectRecord(row.pageId, !picked.has(row.pageId), false)
      else recordAction(row, action)
    }}/>
  const contextRow = recordMenu && visibleRows.find(row => row.pageId === recordMenu.pageId)
  return <section ref={selection.section} className="database" aria-label={database.name}
    onContextMenu={event => {
      const target = event.target
      if (exportMode || !(target instanceof Element) || target.closest('.database') !== event.currentTarget || target.closest('.row-title-input') ||
        target.closest('[contenteditable]')?.getAttribute('contenteditable') === 'true') return
      const popup = target.closest('[popover],dialog')
      if (popup && event.currentTarget.contains(popup)) return
      if ((target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement) && target.selectionStart !== target.selectionEnd) return
      const record = target.closest('[data-record-menu],[data-export-record]')
      const pageId = record?.getAttribute('data-record-menu') ?? record?.getAttribute('data-export-record')
      if (!pageId || !visibleRows.some(row => row.pageId === pageId)) return
      event.preventDefault()
      event.stopPropagation()
      window.clearTimeout(rowOpenTimer.current)
      setRecordMenu(previous => ({ pageId, point: { x: event.clientX, y: event.clientY }, key: (previous?.key ?? 0) + 1 }))
    }}
    onPointerDown={selection.down} onPointerUp={selection.finish} onPointerCancel={selection.finish}
    onDragStartCapture={event => {
      if (selection.suppress.current || event.shiftKey) event.preventDefault()
      else selection.finish()
    }}
    onClickCapture={event => {
      if (selection.suppress.current) { event.preventDefault(); event.stopPropagation(); return }
      selection.clearOnClick(event.target, event.ctrlKey || event.metaKey)
    }}
    onPointerMove={event => {
      selection.move(event)
      if (layout !== 'table' || compactRows || !(event.target instanceof Element) || event.target.closest('.database-row-tools,[popover]')) return
      const host = event.currentTarget
      const target = event.target
      const direct = target.closest<HTMLElement>('tr[data-export-record]')
      const row = direct ?? (target.closest('.database-row-gutter') && Array.from(table.current?.querySelectorAll<HTMLElement>('tr[data-export-record]') ?? []).find(item => {
        const rect = item.getBoundingClientRect()
        return event.clientY >= rect.top && event.clientY < rect.bottom
      }))
      const pageId = row && row.dataset.exportRecord
      const top = row ? Math.round(row.getBoundingClientRect().top - host.getBoundingClientRect().top) : 0
      setRowTools(previous => pageId ? previous?.pageId === pageId && previous.top === top ? previous : { pageId, top } : undefined)
    }} data-export-database={database.id} data-export-view={view.id}
    data-export-fields={JSON.stringify((layout === 'table' ? orderedVisible : visibleFields).map(field => field.id))}>
    {contextRow && recordMenu && renderRecordActions(contextRow, recordMenu)}
    {selection.box && <div className="database-record-marquee" style={selection.box} data-export-control/>}
    {layout === 'table' && !compactRows && <div className="database-row-gutter" data-export-control aria-hidden="true"/>}
    {layout === 'table' && !compactRows && hoveredRow && rowTools && <div className="database-row-tools" style={{ top: rowTools.top }} data-export-control>
      <button type="button" className="icon-button" aria-label={'Добавить запись после «' + titleOf(pages.get(hoveredRow.pageId)) + '»'}
        onClick={() => insertAfter(hoveredRow)}><Plus size={14}/></button>
      {renderRecordActions(hoveredRow)}
    </div>}
    {view.showSourceTitle !== false && <div className="database-top">
      <div className="database-heading">
        <Table2 size={20} aria-hidden="true" />
        <input aria-label="Название базы" value={database.name} placeholder="Название базы" onChange={event => rename(event.target.value)} />
      </div>

    </div>}
    <div className="database-toolbar">
      <div className="table-view-controls">
        <ViewTabs views={views} active={view.id} actions={{
          update: patchView, copy: copyView, canCopy: canCopyView,
          exportCsv: allowCsv && layout === 'table' && !csvBusy ? { id: view.id, run: () => void exportRows() } : undefined,
          exportRecords: allowCsv && !csvBusy ? { id: view.id, run: () => void exportRecordPages() } : undefined,
          duplicate: duplicateView, remove: views.length > 1 ? removeView : undefined,
          configure: (id, anchor) => { if (id !== view.id) selectView(id); openSettings(anchor) },
        }} select={id => {
          selectView(id)
          setDraftPage('')
        }} createView={<details ref={layoutPicker} className="popover view-create" onKeyDown={event => {
          if (event.key === 'Escape') {
            event.currentTarget.open = false
            event.currentTarget.querySelector('summary')?.focus()
          }
        }}>
          <summary className="icon-button" aria-label="Добавить представление" title="Добавить представление"><Plus size={17} /></summary>
          <div className="popup view-create-picker">
            <h3>Добавить представление</h3>
            <LayoutChoices choose={kind => {
              if (layoutPicker.current) layoutPicker.current.open = false
              chooseLayout(kind)
            }} />
          </div>
        </details>} />


      </div>
      <div className="table-actions">
        {!exportMode && commitBatch && hasChatGPT() && <button type="button" className="button ghost small database-ai-trigger" title="ChatGPT: база данных" aria-label="ChatGPT: база данных" disabled={query !== deferredQuery} onClick={()=>setAiOpen(true)}><MessageSquareText size={16}/> <span>ИИ</span></button>}
        {csvStatus && <span className="database-search-count csv-status" role="status">{csvStatus}</span>}
        <div className="database-search"><Search size={16} aria-hidden="true" />
          <input ref={searchInput} type="search" aria-label="Поиск по базе" placeholder="Поиск по базе" value={query}
            onChange={event => setQuery(event.target.value)} onKeyDown={event => {
              if (event.key === 'Escape' && !event.nativeEvent.isComposing && query) { event.preventDefault(); event.stopPropagation(); setQuery('') }
            }} />
          {query && <button className="icon-button database-search-clear" type="button" aria-label="Очистить поиск по базе"
            onClick={() => { setQuery(''); searchInput.current?.focus({ preventScroll: true }) }}><X size={14}/></button>}
        </div>
        {query.trim() && <span className="database-search-count" role="status">{needle ? 'Найдено: ' + rows.length : 'Поиск…'}</span>}
        <button ref={settingsButton} className="button secondary small view-settings-trigger" aria-label="Настроить представление" title="Настроить представление"
          aria-expanded={settings} onClick={event => openSettings(event.currentTarget)}><SlidersHorizontal size={16} aria-hidden="true" /><span>Настройки</span></button>
        <div className="record-create">
          <button className="button primary small create-record" aria-label="Новая запись" onClick={() => createRow(calendarCells)}><Plus size={16} aria-hidden="true" /><span><span className="record-prefix">Новая </span>запись</span></button>
          {changeTemplates && !exportMode && <RecordTemplates database={database} pages={pages} scope={scope} theme={templateTheme}
            change={changeTemplates} create={template => createRow(calendarCells, template)} renderCell={(field, draft, update) => <EditableCell field={field} value={draft.cells[field.id]} update={update}
              context={context({ id: draft.id, pageId: draft.id, cells: draft.cells })}/>} />}
        </div>
      </div>
    </div>
    {aiOpen && commitBatch && <DatabaseAI snapshot={{databaseId:database.id,name:database.name,titleName:primaryField.name,fields:visibleFields,allFieldNames:database.fields.map(field=>field.name),rows:rowsInVisibleGroups(rowsInVisibleGroups(limitedRows, subgroup, view.boardSubgroup), tableGroup ?? timelineGroup ?? (layout === 'board' ? displayField : undefined), view.boardGroup).filter(row=>!hiddenPageIds?.has(row.pageId)).map(row=>({row,title:pages.get(row.pageId)?.title ?? ''})),viewId:view.id,sort:JSON.stringify(activeSorts),filter:JSON.stringify([filters,groups,view.filterMode,view.filtersEnabled]),search:query}} close={()=>setAiOpen(false)} apply={plan=>{
      const fieldIds = new Map<string,string>()
      for (const field of plan.createFields) {
        const id=addField(field.name,field.kind)
        fieldIds.set(field.id,id)
        if(field.options?.length) updateField(id,existing=>({...existing,options:field.options}))
      }
      const resolveId = (id:string) => fieldIds.get(id) ?? id
      const batches = new Map<string,RecordBatch>()
      let renamed=0
      for (const edit of plan.edits) {
        if (edit.isTitle) { renameRow(edit.row.row.pageId,String(edit.after)); renamed++; continue }
        const fieldId=resolveId(edit.field.id)
        const batch=batches.get(fieldId) ?? {fieldId,kind:edit.field.kind,changes:[]}
        batch.changes.push({rowId:edit.row.row.id,before:edit.before,after:edit.after}); batches.set(fieldId,batch)
      }
      const edited=[...batches.values()].reduce((total,batch)=>total+commitBatch(batch).length,0)
      let added=0
      for (const row of plan.add) if (addRow(Object.fromEntries(Object.entries(row.cells).map(([id,value])=>[resolveId(id),value])),row.title)) added++
      setAiNotice('ChatGPT: создано свойств '+fieldIds.size+', изменено ячеек '+(edited+renamed)+'/'+plan.edits.length+', создано записей '+added+'/'+plan.add.length)
      if (plan.search!==undefined) setQuery(plan.search)
      if (plan.sort!==undefined) updateView({sort:undefined,sortsEnabled:true,sorts:plan.sort.map(rule=>({...rule,fieldId:resolveId(rule.fieldId),id:crypto.randomUUID()}))})
      if (plan.filter!==undefined) updateView({filter:undefined,filterGroups:[],filterMode:'all',filtersEnabled:true,filters:plan.filter.map(rule=>({...rule,fieldId:resolveId(rule.fieldId),id:crypto.randomUUID()}))})
    }}/>}
    {aiNotice && <div className="record-batch-notice" role="status"><span>{aiNotice}</span><button type="button" className="icon-button" aria-label="Закрыть уведомление" onClick={()=>setAiNotice('')}><X size={14}/></button></div>}
    {settings && <ViewSettings key={view.id + settingsTab} initialTab={settingsTab} view={{ ...view, endFieldId }} resolvedDisplayId={displayField?.id} fields={database.fields} candidates={candidates}
      update={updateView} close={() => { setSettings(false); (settingsAnchor.current ?? settingsButton.current)?.focus() }}
      propertyPanel={<DatabaseFields initialField={settingsTab === 'fields' ? settingsField : undefined}
        fields={orderedFields} databases={databases} view={view} updateView={updateView} addField={addField} fieldAction={fieldAction} updateField={updateField}
        removeOption={removeOption} optionActions={optionActions} optionUses={(fieldId, option) =>
        [...database.rows, ...(database.templates ?? [])].filter(item => {
          const value = item.cells[fieldId]
          return value === option || Array.isArray(value) && value.includes(option)
        }).length} />}
      filterPanel={<FilterRules titleName={primaryField.name} fields={database.fields} rules={filters} groups={groups} mode={view.filterMode} change={updateView} />}
      sortPanel={<SortRules titleName={primaryField.name} fields={database.fields} rules={sorts} change={updateView} />}
      filterCount={filterCount} sortCount={activeSorts.length} focusName={newView} copyLink={canCopyView?.(view.id) === false ? undefined : () => copyView(view.id)}
      groupPanel={layout === 'board' || layout === 'table' || layout === 'timeline' ? secondary => <BoardGroupSettings secondary={secondary} clearable={layout !== 'board'}
        fields={layout === 'timeline' ? timelineGroupFields : secondary ? candidates.filter(field => field.id !== displayField?.id) : candidates}
        field={layout === 'timeline' ? timelineGroup : secondary ? subgroup : layout === 'table' ? tableGroup : displayField} rows={database.rows}
        value={secondary ? view.boardSubgroup : view.boardGroup}
        collapseGroups={layout === 'table' && !secondary ? setCollapsedGroups : undefined}
        change={group => updateView(secondary ? { boardSubgroup: group } : { boardGroup: group })} /> : undefined}
      duplicate={() => duplicateView(view.id)}
      remove={views.length > 1 ? () => removeView(view.id) : undefined} />}
    {layout === 'board' && displayField && <StatusBoard key={view.id + displayField.id} rows={displayedRows} pages={pages} showIcons={view.showIcons !== false}
      field={displayField} subgroup={subgroup?.id !== displayField.id ? subgroup : undefined} view={exportMode === "full" ? { ...view, batchSize: 0 } : view} visibleFields={visibleFields} recordActions={renderRecordActions} displayValue={(row, field) => fieldDisplayValue(field, context(row))}
      openPage={openPage} addRow={(cells, parent) => { createRow(cells, defaultTemplate, parent) }} updateCell={updateCell} moveRow={moveRow} />}
    {layout === 'calendar' && displayField && <DateCalendar key={view.id + displayField.id} rows={displayedRows} pages={pages} showIcons={view.showIcons !== false}
      field={displayField} endFieldId={endFieldId} week={view.calendarSpan === 'week'} hideWeekends={view.calendarHideWeekends} points={view.calendarPoints}
      colorField={view.calendarColorFieldId === '' ? undefined : database.fields.find(field => field.id === view.calendarColorFieldId) ?? database.fields.find(field => isChoice(field.kind))}
      selectedKey={calendarDay} revealPageId={calendarReveal?.view === view.id && availableRows.some(row => row.pageId === calendarReveal.page) ? calendarReveal.page : undefined} selectDay={selectCalendarDay} today={today} readOnly={!!exportMode}
      setWeek={week => updateView({ calendarSpan: week ? 'week' : 'month' })}
      openPage={openPage} addRow={cells => createRow(cells)} moveRow={moveRow} recordActions={renderRecordActions} />}
    {layout === 'list' && <RecordList rows={displayedRows} pages={pages} showIcons={view.showIcons !== false} openPage={openPage} recordActions={renderRecordActions} fields={visibleFields} displayValue={(row, field) => fieldDisplayValue(field, context(row))} view={view} />}
    {(layout === 'board' || layout === 'calendar') && !displayField && <p className="layout-empty">
      {layout === 'board' ? 'Добавьте поле для группировки в настройках полей.' : 'Добавьте поле «Дата» в настройках полей.'}
    </p>}
    <ExtraViews key={view.id + layout} recordActions={renderRecordActions} fieldValue={(row, field) => fieldDisplayValue(field, context(row))} view={{ ...view, endFieldId }} views={views} rows={displayedRows} fields={visibleFields}
      pages={pages} displayField={displayField} groupField={timelineGroup} updateView={updateView} scope={scope} openPage={openPage} selectView={selectView}
      submit={(title, cells) => addRow(cells, title)}
      renderField={(field, value, update) => <EditableCell scope={scope} field={field} value={value} update={update} />} />
    {(selection.box ? selection.hadSelection : !!selectedIds.length) && <div className="record-selection-bar" data-export-control>
      <span role="status">Выбрано: {selectedIds.length}</span>
      {commitBatch && bulkFields.length > 0 && <button ref={bulkButton} className="button secondary small" type="button"
        disabled={!selectedIds.length} onClick={() => {
          const targets = shownSelection()
          if (targets.length) setBulkTargets(targets)
          else setPicked(new Set())
        }}>Изменить свойство</button>}
      {allowCsv && layout === 'table' && <button className="button ghost small" type="button" disabled={csvBusy} onClick={() => void exportRows(true)}>Скачать CSV</button>}
      <button className="button ghost small" type="button" disabled={!selectedIds.length} onClick={() => {
        const targets = shownSelection()
        if (targets.length) duplicateRecords(targets)
        setPicked(new Set())
      }}>Создать копии</button>
      <button className="button ghost small" type="button" onClick={() => { rangeStart.current = undefined; setPicked(new Set()) }}>Снять выделение</button>
      <button className="button ghost small danger-text" type="button" onClick={() => {
        const targets = shownSelection()
        if (targets.length) trashRecords(targets)
        setPicked(new Set())
      }}>Удалить</button>
    </div>}
    {bulkTargets && commitBatch && <BulkRecordEditor fields={bulkFields} count={bulkTargets.length} close={closeBulk}
      save={(field, mode, value) => {
        const batch = makeRecordBatch(database, bulkTargets, field, mode, value)
        const applied = commitBatch(batch)
        setBulkTargets(undefined)
        setPicked(new Set())
        setBulkNotice(applied.length ? { text: 'Изменено записей: ' + applied.length, undo: { ...batch, changes: applied } }
          : { text: 'Новых изменений нет.' })
      }} renderCell={(field, value, update) => <EditableCell field={field} value={value} update={update}
        context={context({ id: '', pageId: '', cells: {} })}/>} />}
    {bulkNotice && commitBatch && <div className="record-batch-notice" data-export-control>
      <span role="status">{bulkNotice.text}</span>
      {bulkNotice.undo && <button className="button ghost small" type="button" onClick={() => {
        const batch = bulkNotice.undo!
        const restored = commitBatch(batch, true).length
        const skipped = batch.changes.length - restored
        setBulkNotice({ text: skipped ? 'Восстановлено: ' + restored + ' · Пропущено: ' + skipped : 'Изменение отменено.' })
      }}>Отменить</button>}
      <button className="icon-button" type="button" aria-label="Скрыть уведомление об изменении записей" onClick={() => setBulkNotice(undefined)}><X size={14}/></button>
    </div>}
    {layout === 'table' && <div tabIndex={0} aria-label="Прокручиваемая таблица" className={'table-scroll' + (view.verticalLines === false ? ' no-columns' : '') + (view.wrapContent ? ' wrap-cells' : '')}>
      <table ref={table} data-row-numbers={!!view.showRowNumbers} style={{ width: '100%', minWidth: columns.reduce((total, column) => total + widthOf(column.id), 68) }}>
        <colgroup><col style={{ width: 30 }}/>{columns.map(column => <col key={column.id} style={{ width: widthOf(column.id) }} />)}<col style={{ width: 38 }}/></colgroup>
        <thead><tr>
          <th className="record-select-cell" scope="col">
            <input type="checkbox" aria-label="Выделить все показанные записи" checked={allPicked} disabled={!visibleIds.size}
              ref={input => { if (input) input.indeterminate = !!selectedIds.length && !allPicked }}
              onChange={event => { rangeStart.current = undefined; setPicked(event.target.checked ? new Set(visibleIds) : new Set()) }}/>
          </th>
          {columns.map(({ id, name, field }) => <th scope="col" className="column-settings-cell" key={id} data-sticky-head={sticky(id) ? id : undefined} style={sticky(id)}
            aria-sort={sortByField.get(id)?.priority === 1 ? sortByField.get(id)?.direction === 'asc' ? 'ascending' : 'descending' : undefined}>
            <div className="column-heading">
              {field ? <NewField field={field} compact triggerLabel={field.name}
                add={addField} pinned={pinned.includes(id)} onAction={fieldAction} sort={sortByField.get(id)}
                changeIcon={icon => updateField(id, current => ({ ...current, icon }))}
                changeDateTime={showTime => updateField(id, current => ({ ...current, showTime }))}
                configure={anchor => {
                  settingsAnchor.current = anchor
                  setSettingsField(id)
                  setSettingsTab('fields')
                  setNewView(false)
                  setSettings(true)
                }}
                apply={(name, kind) => updateField(id, current => name === current.name && kind === current.kind ? current : ({ ...current, name, kind }))} />
                : <NewField field={primaryField} compact primary triggerLabel={name} add={addField}
                  pinned={pinned.includes('title')} onAction={fieldAction} apply={updateTitleName}
                  sort={sortByField.get(id)} changeIcon={updateTitleIcon}/>}
            </div>
            <ResizeGrip className="column-resize" label={'Ширина столбца «' + name + '»'} size={widthOf(id)} min={90} max={2400}
              resetHint="Двойной щелчок или Enter — ширина по заголовку" onReset={grip => fitColumnHeader(id, grip)}
              onResize={width => setResizing({ id, width })} onCommit={width => resizeColumn(id, width)} />
          </th>)}
          <th className="add-column" scope="col"><NewField compact placement={attachment} onDismiss={() => setAttachment(undefined)} add={(name, kind) => {
            const id = insertField(name, kind, attachment?.beside, attachment?.side)
            setAttachment(undefined)
            return id
          }} onAction={fieldAction}/></th>
        </tr></thead>
        <tbody>
          {!tableGroups.some(group => group.rows.length) && (!limitedRows.length || shown >= limitedRows.length) && <tr><td className="table-empty" colSpan={columns.length + 2}>
            {limitedRows.length ? 'В показанных группах нет записей.' : database.rows.length ? 'Подходящих записей не найдено.' : 'В таблице пока нет записей.'}
          </td></tr>}
          {tableGroups.map(group => <Fragment key={group.key}>
            {tableGroup && <tr className="table-group-heading"><th colSpan={columns.length + 2} scope="rowgroup">
              <div className="table-group-actions">
                <button type="button" className="table-group-toggle" aria-expanded={!collapsed.has(group.key)}
                  aria-label={(collapsed.has(group.key) ? 'Развернуть «' : 'Свернуть «') + group.label + '»'}
                  disabled={!!exportMode} onClick={() => toggleGroup(group.key)}>
                  <ChevronRight size={15} aria-hidden="true"/>
                  <GroupLabel field={tableGroup} group={group}/>
                  <small>{groupCounts.get(group.key) ?? 0}</small>
                </button>
                {!exportMode && <button type="button" className="icon-button" data-export-control
                  aria-label={'Добавить запись в «' + group.label + '»'} onClick={() => {
                    if (collapsed.has(group.key)) toggleGroup(group.key)
                    createRow({ [tableGroup.id]: group.value })
                  }}><Plus size={15}/></button>}
              </div>
            </th></tr>}
            {(collapsed.has(group.key) ? group.rows.filter(row => row.pageId === draftPage) : group.rows).map(row => {
            const Icon = itemIcon(pages.get(row.pageId)?.icon)
            return <tr key={row.id} data-export-record={row.pageId} data-selected={picked.has(row.pageId)}>
            <td className="record-select-cell"><div>
              <input type="checkbox" aria-label={'Выделить «' + titleOf(pages.get(row.pageId)) + '»'} checked={picked.has(row.pageId)}
                onChange={event => selectRecord(row.pageId, event.target.checked,
                  event.nativeEvent instanceof MouseEvent && event.nativeEvent.shiftKey)}/>
            </div></td>
            <td className="record-title-cell" style={sticky("title")}><div className={compactRows ? 'compact-record-title' : undefined}>{row.pageId === draftPage ? <input className="row-title-input" aria-label="Название новой записи"
              placeholder="Без названия" value={pages.get(row.pageId)?.title ?? ''} autoFocus
              onChange={event => renameRow(row.pageId, event.target.value)}
              onBlur={() => setDraftPage('')}
              onKeyDown={event => {
                if (!event.nativeEvent.isComposing && (event.key === 'Enter' || event.key === 'Escape')) event.currentTarget.blur()
              }} />
              : <button className="row-link" onClick={event => {
                window.clearTimeout(rowOpenTimer.current)
                if (exportMode || !(event.target instanceof Element) || !event.target.closest('.row-title') || event.detail === 0 || !matchMedia('(hover: hover)').matches) openPage(row.pageId)
                else if (event.detail === 1) rowOpenTimer.current = window.setTimeout(() => openPage(row.pageId), 450)
              }} onDoubleClick={event => {
                window.clearTimeout(rowOpenTimer.current)
                if (!exportMode && event.target instanceof Element && event.target.closest('.row-title')) setDraftPage(row.pageId)
              }}>{view.showIcons !== false && <Icon size={15} aria-hidden="true" />}<span className="row-title" title={titleOf(pages.get(row.pageId))}>{titleOf(pages.get(row.pageId))}</span><ChevronRight size={14} /></button>}
              {compactRows && !exportMode && <span className="compact-row-actions" data-export-control>{renderRecordActions(row)}</span>}
            </div></td>
            {orderedVisible.map(field => <td key={field.id} style={sticky(field.id)}>
              <EditableCell field={field} value={row.cells[field.id]} context={context(row)} wrap={view.wrapContent} options={optionActions} update={value => updateCell(row, field, value)} />
            </td>)}
            <td className="add-column" aria-hidden="true"/>
          </tr>})}</Fragment>)}
          <tr><td colSpan={columns.length + 2}>
            <button className="button ghost small add-row" onClick={() => createRow()}><Plus size={16} /> Добавить строку</button>
          </td></tr>
        </tbody>
        {!!database.rows.length && (!exportMode || hasVisibleTotals) && <tfoot><tr className="column-totals" data-has-totals={hasVisibleTotals || undefined}>
          <td aria-hidden="true"/>
          {columns.map(({ id, name, field }) => {
            const total = columnTotals.get(id)
            const label = 'Итог по столбцу «' + name + '»'
            const display = total ? <span className="column-total-result" title={total.label + ': ' + total.value}>
              <span>{total.label}</span><strong>{total.value}</strong>
            </span> : 'Итог'
            return <td key={id} style={sticky(id)} data-calculated={!!total || undefined} aria-label={exportMode ? label : undefined}>
              {exportMode ? total && display : <SettingsSelect value={total?.mode ?? 'none'} aria-label={label} display={display}
                onChange={({ target }) => {
                  const mode = calculationChoices(field?.kind ?? 'text').find(([key]) => key === target.value)?.[0]
                  if (!mode) return
                  const settings = { ...view.columnCalculations }
                  if (mode === 'none') delete settings[id]
                  else settings[id] = mode
                  updateView({ columnCalculations: settings })
                }}>
                {calculationChoices(field?.kind ?? 'text').map(([key, name]) => <option key={key} value={key}>{name}</option>)}
              </SettingsSelect>}
            </td>
          })}
          <td aria-hidden="true"/>
        </tr></tfoot>}
      </table>
    </div>}
    {shown < limitedRows.length && view.loadMode === 'scroll' && <div ref={loadMarker} className="view-load-marker" />}
    {shown < limitedRows.length && view.loadMode !== 'scroll' && <button className="button ghost small add-row" type="button"
      onClick={() => setShownByView(previous => ({ ...previous, [view.id]: shown + batch }))}>
      Показать ещё {Math.min(batch, limitedRows.length - shown)}
    </button>}

  </section>
}
