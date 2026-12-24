import type { NoteBlock } from './editorSchema'

export type PageIcon = string
export type CoverPosition = { x: number; y: number }
export type Page = {
  id: string
  parentId: string | null
  title: string
  icon: PageIcon
  cover?: string
  coverPosition?: CoverPosition
  trashed?: boolean
  blocks: NoteBlock[]
  buildinPartialPrefix?: number
  databaseIds: string[]
  favorite?: boolean
  fullWidth?: boolean
  smallText?: boolean
  showOutline?: boolean
  font?: 'default' | 'serif' | 'mono'
  blockComments?: Record<string, string[]>
  hiddenPropertyIds?: string[]
  createdAt?: string
  createdBy?: string
  editedAt?: string
  editedBy?: string
  guideVersion?: number
  linkedViews?: Record<string, TableView[]>
}
export type FieldKind = 'text' | 'multi-select' | 'date' | 'number' | 'checkbox' | 'place' | 'select' | 'person' | 'files' | 'url' | 'email' | 'phone'
  | 'relation' | 'rollup' | 'formula' | 'button' | 'id' | 'created-at' | 'created-by' | 'edited-at' | 'edited-by'
export type RollupOperation = 'count' | 'filled' | 'sum' | 'average' | 'min' | 'max' | 'earliest' | 'latest' | 'values' | 'unique' | 'snapshot'
export type Field = {
  id: string; name: string; kind: FieldKind; icon?: string
  description?: string; placeholder?: string; wrapText?: boolean; defaultChecked?: boolean
  showTime?: boolean; dateFormat?: 'dmy' | 'iso'; numberFormat?: 'number' | 'percent' | 'RUB' | 'USD' | 'EUR'; decimals?: number
  buttonLabel?: string; fileType?: 'image' | 'audio' | 'video' | 'pdf'
  options?: string[]; optionColors?: Record<string, OptionColor>
  targetDatabaseId?: string; pairedRelationId?: string; relationId?: string; rollupFieldId?: string; expression?: string
  rollupOperation?: RollupOperation; importedRollup?: boolean
}
export type Cell = string | number | boolean | string[]
export type Row = { id: string; pageId: string; parentRowId?: string; cells: Record<string, Cell> }
export const relationPageIds = (value: Cell | undefined) => Array.isArray(value) ? value : typeof value === 'string' && value ? [value] : []
export const partialBuildinRelationKey = (fieldId: string) => '!buildin-partial:' + fieldId
export type ViewLayout = 'table' | 'board' | 'calendar' | 'list' | 'gallery' | 'chart' | 'dashboard' | 'timeline' | 'feed' | 'map' | 'form'
export type FilterMode = 'all' | 'any'
export type FilterOperator = 'contains' | 'not-contains' | 'starts' | 'ends' | 'eq' | 'neq' | 'gt' | 'gte' | 'lt' | 'lte' | 'relative-date' | 'empty' | 'not-empty'
export type FilterRule = { id: string; fieldId: string; operator: FilterOperator | 'default'; value: string }
export type FilterGroup = { id: string; mode: FilterMode; rules: FilterRule[] }
export type SortRule = { id: string; fieldId: string; direction: 'asc' | 'desc' }
export type BoardGrouping = { fieldId?: string; hideEmpty?: boolean; hiddenKeys?: string[]; collapsedKeys?: string[]; order?: 'asc' | 'desc'; dateMode?: 'relative' | 'exact' }
export type ColumnCalculation = 'none' | 'count' | 'filled' | 'empty' | 'unique' | 'filled-percent'
  | 'sum' | 'average' | 'min' | 'max' | 'checked' | 'checked-percent'
export type TableView = {
  id: string
  name: string
  icon?: string
  layout?: ViewLayout
  displayFieldId?: string
  endFieldId?: string
  metricFieldId?: string
  showSourceTitle?: boolean
  openMode?: 'page' | 'side' | 'center'
  verticalLines?: boolean
  showIcons?: boolean
  wrapContent?: boolean
  hiddenFieldIds?: string[]
  fieldOrder?: string[]
  pinnedFieldIds?: string[]
  columnWidths?: Record<string, number>
  columnCalculations?: Record<string, ColumnCalculation>
  limit?: number
  filters?: FilterRule[]
  filterGroups?: FilterGroup[]
  boardCardSize?: 'compact' | 'normal' | 'wide'
  galleryCardSize?: 'small' | 'medium' | 'large'
  boardGroup?: BoardGrouping
  boardSubgroup?: BoardGrouping
  showSubitems?: boolean
  cardPreview?: 'cover' | 'none'
  cardOrientation?: 'landscape' | 'portrait'
  fitCardImage?: boolean
  showPropertyNames?: boolean
  showRowNumbers?: boolean
  batchSize?: number
  loadMode?: 'scroll' | 'button'
  calendarHideWeekends?: boolean
  calendarPoints?: boolean
  calendarSpan?: 'month' | 'week'
  timelineScale?: 'auto' | 'day' | 'week' | 'month'
  calendarColorFieldId?: string
  filtersEnabled?: boolean
  sortsEnabled?: boolean
  filterMode?: FilterMode
  sorts?: SortRule[]
  filter?: { fieldId: string; value: string }
  sort?: { fieldId: string; direction: 'asc' | 'desc' }
}
export type RecordTemplate = { id: string; name: string; title: string; icon: string; cover?: string; coverPosition?: CoverPosition; blocks: Page['blocks']; cells: Record<string, Cell> }
export type Database = { id: string; name: string; fields: Field[]; rows: Row[]; views?: TableView[]; titleIcon?: string; titleFieldName?: string; sourceTitleFieldId?: string; templates?: RecordTemplate[]; defaultTemplateId?: string }

export const DEFAULT_TABLE_VIEW: TableView = { id: 'default', name: 'Таблица' }
export type Workspace = { schema: 1; pages: Page[]; databases: Database[] }
export type CachedWorkspace = { data: Workspace; revision: number | null; storageRevision?: number; dirty: boolean; localWriteId?: string; cloudWriterId?: string; cloudBase?: Workspace; cloudAttempt?: { id: string; snapshot: Omit<CachedWorkspace, 'cloudAttempt'> } }

export const HOME_ID = 'home'
export const STATUS_OPTIONS = ['В процессе', 'Запланировано', 'Готово']
export function removeFieldOption(database: Database, fieldId: string, option: string): Database {
  const field = database.fields.find(item => item.id === fieldId)
  if (!field || !statusOptions(field).includes(option)) return database

  function clear(cells: Record<string, Cell>) {
    const value = cells[fieldId]
    if (value !== option && !(Array.isArray(value) && value.includes(option))) return cells
    const next = { ...cells }
    const remaining = Array.isArray(value) ? value.filter(item => item !== option) : []
    if (remaining.length) next[fieldId] = remaining
    else delete next[fieldId]
    return next
  }

  function clearOption<T extends { cells: Record<string, Cell> }>(item: T): T {
    const cells = clear(item.cells)
    return cells === item.cells ? item : { ...item, cells }
  }

  const colors = { ...field.optionColors }
  delete colors[option]
  return {
    ...database,
    fields: database.fields.map(item => item === field ?
      { ...field, options: statusOptions(field).filter(value => value !== option), optionColors: colors } : item),
    rows: database.rows.map(clearOption),
    templates: database.templates?.map(clearOption),
  }
}

export function statusOptions(field: Field) {
  return field.options ?? []
}

export const FIELD_LABELS: Record<FieldKind, string> = {
  text: 'Текст', number: 'Число', checkbox: 'Чекбокс', select: 'Выбор',
  'multi-select': 'Мультивыбор', date: 'Дата', person: 'Человек', files: 'Файлы и медиа',
  url: 'Ссылка', email: 'Эл. почта', phone: 'Телефон', place: 'Координаты',
  formula: 'Формула', relation: 'Связь', rollup: 'Сводка', button: 'Кнопка', id: 'ID записи',
  'created-at': 'Дата создания', 'created-by': 'Кто создал', 'edited-at': 'Дата изменения', 'edited-by': 'Кто изменил',
}

export const isChoice = (kind: FieldKind) => kind === 'select' || kind === 'multi-select'

export function newRecordCells(fields: Field[], supplied: Record<string, Cell>) {
  const cells: Record<string, Cell> = {}
  for (const field of fields) {
    if (Object.hasOwn(supplied, field.id)) cells[field.id] = supplied[field.id]
    else if (field.kind === 'checkbox' && field.defaultChecked) cells[field.id] = true
  }
  return cells
}

export function fieldFallback(kind: FieldKind) {
  return kind === 'place' ? 'map' : kind === 'multi-select' ? 'list' : kind
}

export function titleOf(page?: Page) {
  return page?.title.trim() || 'Без названия'
}

export function editorBlocks(page: Pick<Page, 'id' | 'blocks'>): Page['blocks'] {
  return page.blocks.length ? page.blocks : [{ id: 'block-' + page.id + '-0', type: 'paragraph' }]
}

export function createPage(parentId: string | null, title = '', icon: PageIcon = 'file'): Page {
  const id = crypto.randomUUID()
  return { id, parentId, title, icon, blocks: editorBlocks({ id, blocks: [] }), databaseIds: [] }
}

export function seedWorkspace(): Workspace {
  const reading = [
    { id: 'atomic', title: 'Атомные привычки', status: 'В процессе', genre: 'Нон-фикшн', date: '2026-11-28' },
    { id: 'dune', title: 'Дюна', status: 'Запланировано', genre: 'Фантастика', date: '' },
    { id: 'flowers', title: 'Цветы для Элджернона', status: 'Готово', genre: 'Художественная', date: '2026-11-15' },
  ]
  return {
    schema: 1,
    pages: [
      { id: 'ideas', parentId: null, title: 'Блокнот идей', icon: 'sparkles', blocks: [{ type: 'paragraph' }], databaseIds: [] },
      { id: 'projects', parentId: null, title: 'Проекты', icon: 'folder', blocks: [{ type: 'paragraph' }], databaseIds: [] },
      { id: 'library', parentId: null, title: 'Материалы', icon: 'book', blocks: [{ type: 'paragraph' }], databaseIds: ['reading'] },
      ...reading.map(({ id, title }): Page => ({
        id, title, parentId: null, icon: 'book', blocks: [{ type: 'paragraph' }], databaseIds: [],
      })),
    ],
    databases: [{
      id: 'reading', name: 'Список чтения',
      fields: [
        { id: 'status', name: 'Состояние', kind: 'multi-select', options: STATUS_OPTIONS },
        { id: 'genre', name: 'Жанр', kind: 'text' },
        { id: 'date', name: 'Дата', kind: 'date' },
      ],
      rows: reading.map(({ id, status, genre, date }) => ({ id, pageId: id, cells: { status, genre, date } })),
    }],
  }
}

export function ancestry(pages: Page[], id: string): Page[] {
  const path: Page[] = []
  const seen = new Set<string>()
  let current = pages.find(page => page.id === id)
  while (current && !seen.has(current.id)) {
    path.unshift(current)
    seen.add(current.id)
    current = pages.find(page => page.id === current?.parentId)
  }
  return path
}

export const OPTION_COLORS = {
  gray: 'Серый', rose: 'Розовый', red: 'Красный', coral: 'Коралловый', orange: 'Оранжевый',
  amber: 'Янтарный', yellow: 'Жёлтый', lime: 'Лаймовый', green: 'Зелёный', emerald: 'Изумрудный',
  teal: 'Бирюзовый', cyan: 'Голубой', blue: 'Синий', indigo: 'Индиго',
  violet: 'Фиолетовый', purple: 'Пурпурный', fuchsia: 'Фуксия', brown: 'Коричневый',
} as const
export type OptionColor = keyof typeof OPTION_COLORS

export function optionColor(field: Field, value: string): OptionColor {
  if (!value) return 'gray'
  const chosen = field.optionColors?.[value]
  if (chosen && Object.hasOwn(OPTION_COLORS, chosen)) return chosen
  const status = value.trim().toLocaleLowerCase('ru')
  if (String(field.kind) === 'status') {
    if (['готово', 'завершено', 'done', 'complete'].includes(status)) return 'emerald'
    if (['в процессе', 'открыто', 'open', 'in progress'].includes(status)) return 'blue'
    if (['запланировано', 'planned'].includes(status)) return 'amber'
  }
  const colors: OptionColor[] = ['blue', 'emerald', 'amber', 'violet', 'rose', 'teal', 'orange', 'fuchsia', 'cyan', 'brown', 'lime', 'indigo', 'coral', 'red', 'purple', 'green', 'yellow']
  return colors[Math.max(0, (field.options ?? (String(field.kind) === 'status' ? STATUS_OPTIONS : [])).indexOf(value)) % colors.length]
}

export function dateInputValue(input?: Cell) {
  if (typeof input !== 'string') return ''
  const match = /^(\d{4})[-/](\d{2})[-/](\d{2})(?:$|[T |])/.exec(input)
  if (!match) return ''
  const [, year, month, day] = match
  const result = year + '-' + month + '-' + day
  const time = Date.parse(result + 'T00:00:00Z')
  return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === result ? result : ''
}

export function dateRangeValue(start: string, end = '') {
  const first = dateInputValue(start)
  const last = dateInputValue(end)
  if (!first) return undefined
  return first + start.slice(10) + (last ? '|' + last + end.slice(10) : '')
}

export function updateDateCellValue(value: Cell | undefined, start: string, time?: string, end?: string) {
  const day = dateInputValue(start)
  if (!day) return ''
  const [prior, priorEnd = ''] = typeof value === 'string' ? value.split('|') : ['']
  const clock = /^([T ])(\d{2}:\d{2})(.*)$/.exec(prior.slice(10))
  const nextTime = time ?? clock?.[2]
  const suffix = nextTime ? (clock?.[1] ?? 'T') + nextTime + (clock?.[3] ?? '') : ''
  const finish = end ?? priorEnd
  const last = dateInputValue(finish)
  const endSuffix = finish.length > 10 ? finish.slice(10) : priorEnd.slice(10)
  return day + suffix + (last >= day ? '|' + last + endSuffix : '')
}

export function dateEndValue(input?: Cell) {
  return typeof input === 'string' ? dateInputValue(input.split('|')[1]) : ''
}

export function dateCellText(value: Cell | undefined, showTime = true, format = 'dmy') {
  const [start, end] = typeof value === 'string' ? value.split('|') : []
  const formatPart = (part?: string) => {
    const date = dateInputValue(part)
    if (!date) return ''
    const time = showTime ? /[T ](\d{2}:\d{2})/.exec(part!)?.[1] : ''
    return (format === 'iso' ? date : date.split('-').reverse().join('.')) + (time ? ' ' + time : '')
  }
  const from = formatPart(start)
  const to = formatPart(end)
  return from && to ? from + ' – ' + to : from
}

function changeOption(database: Database, fieldId: string, previous: string, name: string, color: OptionColor): Database {
  const field = database.fields.find(item => item.id === fieldId)
  if (!field) return database
  const choices = statusOptions(field)
  if (previous !== name && choices.includes(name)) return database
  const options = choices.includes(previous) ? choices.map(item => item === previous ? name : item) : [...choices, name]
  const optionColors = { ...field.optionColors }
  if (previous !== name) delete optionColors[previous]
  optionColors[name] = color
  const rename = <T extends { cells: Record<string, Cell> }>(item: T): T => {
    const value = item.cells[fieldId]
    if (!previous || previous === name || value !== previous && !(Array.isArray(value) && value.includes(previous))) return item
    const next = Array.isArray(value) ? [...new Set(value.map(x => x === previous ? name : x))] : name
    return { ...item, cells: { ...item.cells, [fieldId]: next } }
  }
  return {
    ...database,
    fields: database.fields.map(item => item === field ? { ...field, options, optionColors } : item),
    rows: database.rows.map(rename),
    templates: database.templates?.map(rename),
  }
}

export function changeWorkspaceOption<T extends Pick<Workspace, 'pages' | 'databases'>>(workspace: T, databaseId: string, fieldId: string,
  previous: string, name: string, color: OptionColor): T {
  const source = workspace.databases.find(database => database.id === databaseId)
  if (!source) return workspace
  let database = changeOption(source, fieldId, previous, name, color)
  if (source === database) return workspace
  let pages = workspace.pages
  if (previous && previous !== name) {
    const rule = <R extends { fieldId: string; value: string }>(item: R) =>
      item.fieldId === fieldId && item.value === previous ? { ...item, value: name } : item
    const keys = (items?: string[]) => items?.includes(previous)
      ? [...new Set(items.map(item => item === previous ? name : item))] : items
    const group = (item?: BoardGrouping) => item?.fieldId === fieldId
      ? { ...item, hiddenKeys: keys(item.hiddenKeys), collapsedKeys: keys(item.collapsedKeys) } : item
    const views = (items: TableView[]) => items.map(view => ({
      ...view, filter: view.filter && rule(view.filter), filters: view.filters?.map(rule),
      filterGroups: view.filterGroups?.map(group => ({ ...group, rules: group.rules.map(rule) })),
      boardGroup: group(view.boardGroup), boardSubgroup: group(view.boardSubgroup),
    }))
    if (database.views) database = { ...database, views: views(database.views) }
    pages = pages.map(page => {
      const linked = page.linkedViews?.[databaseId]
      return linked ? { ...page, linkedViews: { ...page.linkedViews, [databaseId]: views(linked) } } : page
    })
  }
  return { ...workspace, pages, databases: workspace.databases.map(item => item === source ? database : item) }
}

const migratedChoices = new WeakMap<Database, Database>()

export function migrateStatusFields(workspace: Workspace): Workspace {
  let changed = false
  const databases = workspace.databases.map(database => {
    const cached = migratedChoices.get(database)
    if (cached) {
      changed ||= cached !== database
      return cached
    }
    const fields = database.fields.filter(field => String(field.kind) === 'status')
    if (!fields.length) {
      migratedChoices.set(database, database)
      return database
    }
    const options = new Map(fields.map(field => [field.id, new Set(field.options ?? STATUS_OPTIONS)]))
    const convert = <T extends { cells: Record<string, Cell> }>(item: T): T => {
      let cells = item.cells
      for (const field of fields) {
        const value = cells[field.id]
        const values = Array.isArray(value) ? value : typeof value === 'string' && value ? [value] : []
        for (const option of values) options.get(field.id)?.add(option)
        if (value !== undefined && !Array.isArray(value)) {
          if (cells === item.cells) cells = { ...cells }
          cells[field.id] = values
        }
      }
      return cells === item.cells ? item : { ...item, cells }
    }
    const rows = database.rows.map(convert)
    const templates = database.templates?.map(convert)
    const next: Database = { ...database, rows, templates, fields: database.fields.map(field => {
      const values = options.get(field.id)
      return values ? { ...field, kind: 'multi-select', options: [...values],
        optionColors: Object.fromEntries([...values].map(value => [value, optionColor(field, value)])) } : field
    }) }
    migratedChoices.set(database, next)
    migratedChoices.set(next, next)
    changed = true
    return next
  })
  return changed ? { ...workspace, databases } : workspace
}

const normalizedDates = new WeakMap<Database, Database>()

export function normalizeWorkspaceDates(workspace: Workspace): Workspace {
  let changed = false
  const databases = workspace.databases.map(database => {
    const cached = normalizedDates.get(database)
    if (cached) {
      changed ||= cached !== database
      return cached
    }
    const dates = database.fields.filter(field => field.kind === 'date' || field.kind === 'rollup' &&
      field.importedRollup && (field.rollupOperation === 'earliest' || field.rollupOperation === 'latest'))
    if (!dates.length) {
      normalizedDates.set(database, database)
      return database
    }
    let modified = false
    const normalizeCells = (cells: Record<string, Cell>) => {
      let next = cells
      for (const { id } of dates) {
        const value = cells[id]
        if (typeof value !== 'string' || !value.includes('/')) continue
        const normalized = value.split('|').map(part => dateRangeValue(part) ?? part).join('|')
        if (normalized === value) continue
        if (next === cells) next = { ...cells }
        next[id] = normalized
      }
      return next
    }
    const rows = database.rows.map(row => {
      const cells = normalizeCells(row.cells)
      if (row.cells === cells) return row
      modified = true
      return { ...row, cells }
    })
    const templates = database.templates?.map(template => {
      const cells = normalizeCells(template.cells)
      if (template.cells === cells) return template
      modified = true
      return { ...template, cells }
    })
    const next = modified ? { ...database, rows, templates } : database
    normalizedDates.set(database, next)
    if (modified) {
      normalizedDates.set(next, next)
      changed = true
    }
    return next
  })
  return changed ? { ...workspace, databases } : workspace
}
