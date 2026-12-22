import { buildinPropertyKey } from './buildinIds'
import { operatorsFor, ruleFieldKind } from './databaseRules'
import { dateInputValue, type ColumnCalculation, type Field, type FilterGroup, type FilterMode, type FilterOperator, type FilterRule, type TableView, type ViewLayout } from './model'

type Dict = Record<string, unknown>
const object = (value: unknown): Dict => value && typeof value === 'object' && !Array.isArray(value) ? value as Dict : {}
const list = (value: unknown): Dict[] => Array.isArray(value) ? value.map(object) : []
const text = (value: unknown): string => typeof value === 'string' ? value : ''
const title = (value: unknown) => text(value) || list(value).map(part => text(part.plain_text) || text(object(part.text).content)).join('')
const layouts = new Set<ViewLayout>(['table', 'list', 'board', 'calendar', 'timeline', 'gallery', 'feed', 'chart', 'map', 'dashboard', 'form'])
const operators: Record<string, FilterOperator> = {
  eq: 'eq', neq: 'neq', gt: 'gt', gte: 'gte', lt: 'lt', lte: 'lte',
  startsWith: 'starts', endsWith: 'ends', isEmpty: 'empty', isNotEmpty: 'not-empty',
  checked: 'eq', unChecked: 'eq',
}
const calculations: Record<string, ColumnCalculation> = {
  count: 'count', count_all: 'count', count_values: 'filled', count_empty: 'empty', count_unique: 'unique',
  sum: 'sum', average: 'average', min: 'min', max: 'max',
}

export function buildinDatabaseView(raw: Dict, index: number, fields: Field[], schema: unknown, titlePropertyId: string | undefined, warn: (message: string) => void): TableView {
  const aliases = new Map<string, string>([['title', 'title']])
  if (titlePropertyId) aliases.set(titlePropertyId, 'title')
  const fieldMap = new Map(fields.map(field => [field.id, field]))
  const fieldKeys = new Map(fields.map(field => [buildinPropertyKey(field.id), field.id]))
  const options = new Map<string, Map<string, string>>()
  for (const [key, property] of Object.entries(object(schema))) {
    const value = object(property)
    const id = text(value.id) || key
    if (value.type === 'title') { aliases.set(key, 'title'); continue }
    const target = fieldKeys.get(buildinPropertyKey(id))
    if (!target) continue
    aliases.set(key, target)
    aliases.set(id, target)
    const names = options.get(target) ?? new Map<string, string>()
    for (const option of list(object(value[text(value.type)]).options)) {
      const optionId = buildinPropertyKey(text(option.id)), name = text(option.name)
      if (optionId && name && !names.has(optionId)) names.set(optionId, name)
    }
    options.set(target, names)
  }
  for (const field of fields) if (!aliases.has(field.id)) aliases.set(field.id, field.id)
  const normalizedAliases = new Map([...aliases].map(([key, target]) => [buildinPropertyKey(key), target]))
  const fieldId = (raw: unknown) => {
    const key = text(raw) || text(object(raw).id)
    return aliases.get(key) ?? normalizedAliases.get(buildinPropertyKey(key))
  }
  const config = object(raw.config)
  const group = object(raw.group_by)
  const order = list(raw.property_layout).flatMap(item => {
    const id = fieldId(item.property_id)
    return id ? [{ item, id }] : []
  })
  const kind = text(raw.type) as ViewLayout
  const layout = layouts.has(kind) ? kind : 'table'
  const size = config.card_size
  const cardSize = size === 'small' || size === 'medium' || size === 'large' ? size : undefined
  const viewId = text(raw.id) || 'buildin-view-' + index
  const dateField = fields.find(field => field.kind === 'date')?.id
  const groupField = fieldId(group.property_id)
  const freeze = typeof config.freeze_column_index === 'number' && Number.isInteger(config.freeze_column_index) ? config.freeze_column_index : -1
  const pinnedFieldIds = freeze >= 0 ? order.slice(0, freeze + 1).filter(({ item }) => item.visible !== false).map(({ id }) => id) : undefined
  const view: TableView = {
    id: viewId, name: title(raw.title) || 'Таблица', layout,
    fieldOrder: [...new Set(order.map(({ id }) => id))],
    hiddenFieldIds: order.filter(({ item }) => item.visible === false).map(({ id }) => id),
    columnWidths: Object.fromEntries(order.flatMap(({ id, item }) => typeof item.width === 'number' && item.width >= 80 && item.width <= 800 ? [[id, item.width]] : [])),
    pinnedFieldIds, wrapContent: typeof config.wrap === 'boolean' ? config.wrap : undefined,
    columnCalculations: Object.fromEntries(Object.entries(object(config.aggregations)).flatMap(([key, value]) => {
      const field = fieldId(key), action = text(object(value).action)
      return field && Object.hasOwn(calculations, action) ? [[field, calculations[action]]] : []
    })),
    displayFieldId: fieldId(config.date_property_id ?? config.start_property_id) || ((layout === 'calendar' || layout === 'timeline') ? dateField : undefined),
    endFieldId: fieldId(config.end_date_property_id ?? config.end_property_id),
    calendarSpan: config.mode === 'week' ? 'week' : undefined,
    galleryCardSize: layout === 'gallery' ? cardSize : undefined,
    boardCardSize: layout === 'board' && cardSize ? { small: 'compact', medium: 'normal', large: 'wide' }[cardSize] as TableView['boardCardSize'] : undefined,
    cardPreview: config.cover_type === 'page_cover' ? 'cover' : config.cover_type === 'none' ? 'none' : undefined,
    showPropertyNames: typeof config.show_property_name === 'boolean' ? config.show_property_name : undefined,
    boardGroup: groupField ? { fieldId: groupField, hideEmpty: group.hide_empty_groups === true, order: ['desc', 'descending'].includes(text(group.sort)) ? 'desc' : 'asc' } : undefined,
    sorts: list(raw.sorts).flatMap((rule, sortIndex) => {
      const id = fieldId(rule.property ?? rule.property_id)
      const direction = text(rule.direction)
      return id && rule.disable !== true && ['asc', 'desc', 'ascending', 'descending'].includes(direction)
        ? [{ id: viewId + '-sort-' + sortIndex, fieldId: id, direction: direction.startsWith('desc') ? 'desc' : 'asc' }] : []
    }),
  }

  if (raw.filter) {
    function expand(condition: Dict, depth = 0): Dict {
      if (condition.type === 'group') return depth < 32
        ? { ...condition, filters: list(condition.filters).map(item => expand(item, depth + 1)) } : condition
      const { operator, mode } = condition
      const key = fieldId(condition.property ?? condition.property_id)
      const field = key && fieldMap.get(key)
      if (!field || !['select', 'multi-select'].includes(field.kind) || (operator !== 'in' && operator !== 'nin') || (mode && mode !== 'any')) return condition
      const value = text(condition.value)
      const values = field.options?.includes(value) ? [value] : [...new Set(value.split(',').map(item => item.trim()))]
      const filters = values.map(value => ({ ...condition, operator: operator === 'in' ? 'eq' : 'neq', value }))
      return filters.length === 1 ? filters[0]
        : { type: 'group', operator: operator === 'in' ? 'or' : 'and', filters }
    }
    const filter = expand(object(raw.filter))
    let serial = 0
    const makeId = () => viewId + '-filter-' + ++serial
    const parseRule = (rule: Dict): FilterRule | undefined => {
      const id = fieldId(rule.property ?? rule.property_id)
      const k = id === 'title' ? 'text' : id && ruleFieldKind(fieldMap.get(id))
      const operator = text(rule.operator)
      if (!id || !k || ['person', 'files', 'relation', 'formula', 'rollup'].includes(k)) return
      if (!Object.hasOwn(operators, operator)) return
      let action = operators[operator]
      let value = typeof rule.value === 'number' || typeof rule.value === 'boolean' ? String(rule.value) : text(rule.value)
      if (operator === 'checked' || operator === 'unChecked') value = String(operator === 'checked')
      if (['date', 'created-at', 'edited-at'].includes(k) && !['empty', 'not-empty'].includes(action)) {
        if (action === 'eq' && ['today', 'tomorrow', 'yesterday', 'last_7_days'].includes(value)) {
          action = 'relative-date'
          if (value === 'last_7_days') value = 'past-7'
        }
        else {
          value = dateInputValue(value.replaceAll('/', '-'))
          if (!value) return
        }
      }
      if (k === 'checkbox' && !['true', 'false'].includes(value)) return
      if (k === 'number' && !['empty', 'not-empty'].includes(action) && (!value.trim() || !Number.isFinite(Number(value)))) return
      if (['select', 'multi-select'].includes(k) && !['empty', 'not-empty'].includes(action)) {
        const name = options.get(id)?.get(buildinPropertyKey(value))
        if (!name && !fieldMap.get(id)?.options?.includes(value)) return
        value = name ?? value
      }
      if (!operatorsFor(k).includes(action)) return
      return { id: makeId(), fieldId: id, operator: action, value }
    }
    const groupMode = (group: Dict): FilterMode | undefined => group.operator === 'and' ? 'all' : group.operator === 'or' ? 'any' : undefined
    function flatten(group: Dict, depth = 0): Dict[] {
      return list(group.filters).flatMap(item =>
        depth < 32 && item.type === 'group' && item.operator === group.operator ? flatten(item, depth + 1) : [item])
    }
    const conditions = filter.type === 'group' ? flatten(filter) : [filter]
    const mode = filter.type === 'group' ? groupMode(filter) : 'all'
    const rules: FilterRule[] = [], groups: FilterGroup[] = []
    let supported = !!mode
    for (const condition of conditions) {
      if (condition.type === 'group') {
        const mode = groupMode(condition)
        const rules = flatten(condition).map(parseRule)
        if (mode && rules.length && rules.every(rule => !!rule)) groups.push({ id: makeId(), mode, rules })
        else supported = false
      } else {
        const rule = parseRule(condition)
        if (rule) rules.push(rule)
        else supported = false
      }
    }
    if (supported) Object.assign(view, { filters: rules, filterGroups: groups, filterMode: mode })
    else warn('Фильтр вида «' + view.name + '» не перенесён: в нём есть неподдерживаемые условия. Все записи сохранены.')
  }
  return view
}
