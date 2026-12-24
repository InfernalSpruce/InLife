import { datePeriods, isDatePeriod } from './calendarDates'
import { useId, useRef, useState, type KeyboardEvent } from 'react'
import { itemIcon } from './IconPicker'
import { SettingsSelect } from './SettingsSelect'
import { ArrowDown, ArrowUp, Check, ChevronDown, GripVertical, Plus, Search, X } from 'lucide-react'
import { operatorsFor, resolvedOperator, ruleFieldKind } from './databaseRules'
import { fieldFallback, statusOptions, type Field, type FilterGroup, type FilterMode, type FilterOperator, type FilterRule, type SortRule, type TableView } from './model'

const operatorLabels: Record<FilterOperator, string> = {
  contains: 'Содержит', 'not-contains': 'Не содержит', starts: 'Начинается с', ends: 'Заканчивается на',
  eq: 'Равно', neq: 'Не равно', gt: 'Больше', gte: 'Не меньше', lt: 'Меньше', lte: 'Не больше',
  empty: 'Пусто', 'not-empty': 'Заполнено', 'relative-date': 'В периоде',
}
const dateOperators: Partial<Record<FilterOperator, string>> = { gt: 'Позже', gte: 'В этот день или позже', lt: 'Раньше', lte: 'В этот день или раньше' }
function fieldOptions({ fields, titleName, excluded = [] }: { fields: Field[]; titleName: string; excluded?: string[] }) {
  return <>{!excluded.includes('title') && <option value="title">{titleName}</option>}
    {fields.filter(field => !excluded.includes(field.id)).map(field => <option key={field.id} value={field.id}>{field.name}</option>)}</>
}
type Change = (changes: Partial<TableView>) => void

type FilterProps = { fields: Field[]; titleName: string }

function FilterModeSelect({ mode, label, onChange }: { mode?: FilterMode; label: string; onChange: (mode: FilterMode) => void }) {
  return <SettingsSelect label={label} value={mode ?? 'all'} onChange={event => onChange(event.target.value === 'any' ? 'any' : 'all')}>
    <option value="all">Все · И</option><option value="any">Любое · ИЛИ</option>
  </SettingsSelect>
}

function newCondition(): FilterRule {
  return { id: crypto.randomUUID(), fieldId: 'title', operator: 'contains', value: '' }
}

function FilterConditions({ fields, titleName, rules, onChange, groupIndex }: FilterProps & {
  rules: FilterRule[]; onChange: (rules: FilterRule[]) => void; groupIndex?: number
}) {
  function replace(id: string, patch: Partial<FilterRule>) {
    onChange(rules.map(rule => rule.id === id ? { ...rule, ...patch } : rule))
  }
  return <>
    {rules.map((rule, index) => {
      const field = fields.find(item => item.id === rule.fieldId)
      const kind = ruleFieldKind(field) ?? 'text'
      const choices = operatorsFor(kind)
      const operator = resolvedOperator(rule, kind) ?? ''
      const isDate = kind === 'date' || kind === 'created-at' || kind === 'edited-at'
      const label = 'Условие ' + (index + 1)
      return <div className="rule-card" role="group" aria-label={label} key={rule.id}>
        <div className="rule-line">
          <SettingsSelect aria-label="Поле" value={rule.fieldId} onChange={event => {
            const fieldId = event.target.value
            replace(rule.id, { fieldId, operator: operatorsFor(ruleFieldKind(fields.find(item => item.id === fieldId)) ?? 'text')[0], value: '' })
          }}>{fieldOptions({ fields, titleName })}</SettingsSelect>
          <SettingsSelect aria-label="Оператор" value={operator} onChange={event => {
            const next = event.target.value as FilterOperator
            const value = next === 'relative-date' ? 'today' : operator === 'relative-date' ? '' : rule.value
            replace(rule.id, { operator: next, value })
          }}>
            {!operator && <option value="" disabled>Выбрать оператор</option>}
            {choices.map(choice => <option key={choice} value={choice}>{(isDate && dateOperators[choice]) || operatorLabels[choice]}</option>)}
          </SettingsSelect>
          <button type="button" className="icon-button" aria-label={'Удалить условие ' + (index + 1)}
            onClick={() => onChange(rules.filter(item => item.id !== rule.id))}><X size={15} /></button>
        </div>
        {operator && operator !== 'empty' && operator !== 'not-empty' && <div className="rule-value">
          {operator === 'relative-date' ? <SettingsSelect aria-label="Период даты" value={rule.value}
            onChange={event => { if (isDatePeriod(event.target.value)) replace(rule.id, { value: event.target.value }) }}>
            {Object.entries(datePeriods).map(([id, name]) => <option key={id} value={id}>{name}</option>)}
          </SettingsSelect> : field && ['select', 'multi-select', 'checkbox'].includes(kind)
            ? <SettingsSelect aria-label="Значение" value={rule.value} onChange={event => replace(rule.id, { value: event.target.value })}>
              <option value="">Выбрать</option>
              {kind === 'checkbox' ? <><option value="true">Отмечен</option><option value="false">Не отмечен</option></>
                : [...new Set([...statusOptions(field), ...(rule.value ? [rule.value] : [])])].map(option => <option key={option} value={option}>{option}</option>)}
            </SettingsSelect>
            : <input aria-label="Значение" placeholder="Значение" type={isDate ? 'date' : ['number','formula','rollup'].includes(kind) ? 'number' : 'text'} value={rule.value}
              step={['number','formula','rollup'].includes(kind) ? 'any' : undefined} onChange={event => replace(rule.id, { value: event.target.value })} />}
        </div>}
      </div>
    })}
    {groupIndex !== undefined && <button type="button" className="button ghost small"
      aria-label={'Добавить условие в группу ' + groupIndex} onClick={() => onChange([...rules, newCondition()])}>
      <Plus size={15} /> Добавить условие
    </button>}
  </>
}

export function FilterRules({ fields, rules, groups = [], mode, change, titleName }: FilterProps & {
  rules: FilterRule[]; groups?: FilterGroup[]; mode?: FilterMode; change: Change
}) {
  function editGroup(id: string, patch: Partial<FilterGroup>) {
    change({ filterGroups: groups.map(group => group.id === id ? { ...group, ...patch } : group) })
  }
  const save = (filters: FilterRule[]) => change({ filter: undefined, filters })

  return <div className="settings-rules">
    {rules.length + groups.length > 1 && <div className="filter-mode-line">Совпадение<FilterModeSelect label="Совпадение" mode={mode}
      onChange={filterMode => change({ filterMode })} /></div>}
    {!rules.length && !groups.length && <p className="settings-empty">Показаны все записи.</p>}
    <FilterConditions fields={fields} titleName={titleName} rules={rules} onChange={save} />
    {groups.map((group, index) => <section key={group.id} className="filter-group" aria-label={'Группа условий ' + (index + 1)}>
      <div className="filter-group-heading">
        <strong>Группа {index + 1}</strong>
        <FilterModeSelect label={'Совпадение в группе ' + (index + 1)} mode={group.mode}
          onChange={mode => editGroup(group.id, { mode })} />
        <button type="button" className="icon-button" aria-label={'Удалить группу ' + (index + 1)}
          onClick={() => change({ filterGroups: groups.filter(item => item.id !== group.id) })}><X size={16}/></button>
      </div>
      <FilterConditions fields={fields} titleName={titleName} rules={group.rules} groupIndex={index + 1}
        onChange={rules => editGroup(group.id, { rules })} />
    </section>)}
    <div className="filter-actions">
      <button type="button" className="button secondary small" onClick={() => save([...rules, newCondition()])}><Plus size={16}/> Добавить условие</button>
      <button type="button" className="button ghost small" onClick={() => change({
        filterGroups: [...groups, { id: crypto.randomUUID(), mode: 'all', rules: [newCondition()] }],
      })}><Plus size={16}/> Добавить группу</button>
    </div>
  </div>
}

type SortField = Pick<Field, 'id' | 'name' | 'icon' | 'kind'>

function SortFieldList({ id, fields, selected, pick, close }: {
  id: string; fields: SortField[]; selected?: string; pick: (id: string) => void; close: () => void
}) {
  const [query, setQuery] = useState('')
  const list = useRef<HTMLDivElement>(null)
  const search = useRef<HTMLInputElement>(null)
  const results = fields.filter(field => field.name.toLocaleLowerCase('ru').includes(query.trim().toLocaleLowerCase('ru')))

  function onKeyDown(event: KeyboardEvent) {
    if (event.key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      close()
      return
    }
    if (!['ArrowDown', 'ArrowUp'].includes(event.key)) return
    event.preventDefault()
    const buttons = Array.from(list.current?.querySelectorAll<HTMLButtonElement>('button') ?? [])
    const from = buttons.indexOf(document.activeElement as HTMLButtonElement)
    if (event.key === 'ArrowUp' && from === 0) search.current?.focus()
    else if (from === -1) buttons[event.key === 'ArrowDown' ? 0 : buttons.length - 1]?.focus()
    else buttons[from + (event.key === 'ArrowDown' ? 1 : -1)]?.focus()
  }

  return <div id={id} className="sort-field-list" onKeyDown={onKeyDown}>
    <div className="sort-field-search"><Search size={14} aria-hidden="true"/>
      <input ref={search} type="search" autoFocus aria-label="Поиск поля сортировки" value={query} placeholder="Найти поле"
        onChange={event => setQuery(event.target.value)} />
    </div>
    <div ref={list} className="sort-field-results" role="listbox" aria-label="Поля для сортировки">
      {results.map(field => {
        const Icon = itemIcon(field.icon, fieldFallback(field.kind))
        return <button key={field.id} type="button" role="option" aria-selected={field.id === selected}
          onClick={() => pick(field.id)}><Icon size={15} aria-hidden="true"/>
          <span>{field.name}</span>{field.id === selected && <Check size={15} aria-hidden="true"/>}</button>
      })}
    </div>
    {!results.length && <p className="settings-empty">Поля не найдены.</p>}
  </div>
}

export function SortRules({ fields, rules, change, titleName }: { fields: Field[]; titleName: string; rules: SortRule[]; change: Change }) {
  const allFields: SortField[] = [{ id: 'title', name: titleName, kind: 'text' }, ...fields]
  const byId = new Map(allFields.map(field => [field.id, field]))
  const current = rules.filter(rule => byId.has(rule.fieldId))
  const used = new Set(current.map(rule => rule.fieldId))
  const available = allFields.filter(field => !used.has(field.id))
  const [expanded, setExpanded] = useState<string>()
  const [sortDrag, setSortDrag] = useState<{ from: string; over?: string }>()
  const sortDragType = 'application/x-inlife-sort-rule'
  const id = useId()
  const anchor = useRef<HTMLButtonElement>(null)
  const save = (sorts: SortRule[]) => change({ sort: undefined, sorts })
  function close() {
    setExpanded(undefined)
    anchor.current?.focus({ preventScroll: true })
  }
  function moveRule(from: number, to: number) {
    if (from < 0 || to < 0 || to >= current.length || from === to) return
    const ordered = [...current]
    const [rule] = ordered.splice(from, 1)
    ordered.splice(to, 0, rule)
    save(ordered)
  }
  function changeRule(rule: SortRule, patch: Partial<SortRule>) {
    save(current.map(item => item.id === rule.id ? { ...item, ...patch } : item))
  }

  return <div className="sort-rules">
    {!current.length && <p className="settings-empty">Записи в исходном порядке.</p>}
    {current.map((rule, index) => {
      const field = byId.get(rule.fieldId)!
      const Icon = itemIcon(field.icon, fieldFallback(field.kind))
      const listId = id + '-field-' + index
      return <section className="sort-rule" aria-label={'Приоритет ' + (index + 1)} key={rule.id}
        data-drag-target={sortDrag?.over === rule.id || undefined}
        onDragOver={event => {
          if (!sortDrag || sortDrag.from === rule.id || !event.dataTransfer.types.includes(sortDragType)) return
          event.preventDefault()
          event.dataTransfer.dropEffect = 'move'
          if (sortDrag.over !== rule.id) setSortDrag({ ...sortDrag, over: rule.id })
        }}
        onDragLeave={event => {
          if (sortDrag?.over === rule.id && !(event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget))) {
            setSortDrag({ from: sortDrag.from })
          }
        }}
        onDrop={event => {
          const from = current.findIndex(item => item.id === event.dataTransfer.getData(sortDragType))
          if (!sortDrag || from < 0) return
          event.preventDefault()
          event.stopPropagation()
          moveRule(from, index)
          setSortDrag(undefined)
        }}>
        <div className="sort-rule-heading">
          {current.length > 1 && <span className="sort-grip" draggable aria-hidden="true" title="Перетащить правило сортировки"
            onDragStart={event => {
              event.stopPropagation()
              event.dataTransfer.effectAllowed = 'move'
              event.dataTransfer.setData(sortDragType, rule.id)
              setSortDrag({ from: rule.id })
            }} onDragEnd={() => setSortDrag(undefined)}><GripVertical size={16}/></span>}
          <span className="sort-priority" title={'Приоритет ' + (index + 1)}>{index + 1}</span>
          <button type="button" className="sort-field-trigger" aria-expanded={expanded === rule.id}
            aria-label={'Поле сортировки: ' + field.name} aria-controls={expanded === rule.id ? listId : undefined}
            onClick={event => { anchor.current = event.currentTarget; setExpanded(expanded === rule.id ? undefined : rule.id) }}>
            <Icon size={15} aria-hidden="true"/><span>{field.name}</span><ChevronDown size={14} aria-hidden="true"/>
          </button>
          <button type="button" className="icon-button" aria-label={'Удалить сортировку ' + (index + 1)}
            onClick={() => {
              if (expanded === rule.id) setExpanded(undefined)
              save(current.filter(item => item.id !== rule.id))
            }}><X size={15}/></button>
        </div>
        {expanded === rule.id && <SortFieldList id={listId} selected={rule.fieldId} close={close}
          fields={allFields.filter(option => option.id === rule.fieldId || !used.has(option.id))}
          pick={fieldId => { changeRule(rule, { fieldId }); close() }} />}
        <div className="sort-rule-controls">
          <div className="sort-direction" role="group" aria-label={'Порядок сортировки ' + (index + 1)}>
            <button type="button" aria-pressed={rule.direction === 'asc'}
              onClick={() => changeRule(rule, { direction: 'asc' })}><ArrowUp size={13}/> По возрастанию</button>
            <button type="button" aria-pressed={rule.direction === 'desc'}
              onClick={() => changeRule(rule, { direction: 'desc' })}><ArrowDown size={13}/> По убыванию</button>
          </div>
          {current.length > 1 && <div className="sort-move">
            {([-1, 1] as const).map(delta => {
              const target = index + delta
              const Icon = delta < 0 ? ArrowUp : ArrowDown
              return <button type="button" className="icon-button" key={delta}
                aria-label={delta < 0 ? 'Повысить приоритет' : 'Понизить приоритет'}
                disabled={target < 0 || target >= current.length} onClick={() => moveRule(index, target)}><Icon size={14}/></button>
            })}
          </div>}
        </div>
      </section>
    })}
    {expanded === 'new' && <SortFieldList id={id + '-new'} fields={available} close={close} pick={fieldId => {
      save([...current, { id: crypto.randomUUID(), fieldId, direction: 'asc' }])
      close()
    }}/>}
    <div className="sort-actions">
      {!!available.length && <button type="button" className="button secondary small" aria-expanded={expanded === 'new'}
        aria-controls={expanded === 'new' ? id + '-new' : undefined}
        onClick={event => { anchor.current = event.currentTarget; setExpanded(expanded === 'new' ? undefined : 'new') }}>
        <Plus size={16}/> Добавить сортировку
      </button>}
      {!!current.length && <button type="button" className="button ghost small"
        onClick={() => { setExpanded(undefined); save([]) }}>Сбросить сортировку</button>}
    </div>
  </div>
}
