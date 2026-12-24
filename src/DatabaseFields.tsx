import { SettingsSelect } from './SettingsSelect'
import { ArrowDown, ArrowLeft, ArrowUp, Check, ChevronRight, Eye, EyeOff, GripVertical, Plus, Search, Trash2, X } from 'lucide-react'
import { NewField, type FieldAction } from './NewField'
import { useId, useRef, useState, type ReactNode } from 'react'
import type { OptionActions } from './CellPickers'
import { useAnchoredPopover } from './useAnchoredPopover'
import { IconPicker, itemIcon } from './IconPicker'
import { FIELD_LABELS, fieldFallback, isChoice, OPTION_COLORS, optionColor, statusOptions, type Database, type Field, type FieldKind, type OptionColor, type RollupOperation, type TableView } from './model'

type Props = {
  fields: Field[]
  databases: Database[]
  view: TableView
  updateView: (change: Partial<TableView>) => void
  addField: (name: string, kind: FieldKind) => string
  fieldAction: (action: FieldAction, id: string, draft: { name: string; kind: FieldKind }) => void
  updateField: (id: string, change: (field: Field) => Field) => void
  removeOption: (fieldId: string, option: string) => void
  optionUses: (fieldId: string, option: string) => number
  optionActions: OptionActions
  initialField?: string
}

const dragType = 'application/x-listva-field'

export function DatabaseFields({ fields, databases, view, updateView, addField, fieldAction, updateField, removeOption, optionUses, optionActions, initialField }: Props) {
  const [editing, setEditing] = useState(initialField ?? '')
  const [drag, setDrag] = useState('')
  const [drop, setDrop] = useState<{ id: string; after: boolean } | null>(null)
  const [confirmDelete, setConfirmDelete] = useState('')
  const [query, setQuery] = useState('')
  const needle = query.trim().toLocaleLowerCase('ru')
  const results = fields.filter(field => field.name.toLocaleLowerCase('ru').includes(needle))
  const hidden = view.hiddenFieldIds ?? []
  const hasHidden = results.some(field => hidden.includes(field.id))

  function move(id: string, target: string, after: boolean) {
    if (id === target || !fields.some(field => field.id === id)) return
    const order = fields.map(field => field.id).filter(value => value !== id)
    const index = order.indexOf(target)
    if (index < 0) return
    order.splice(index + Number(after), 0, id)
    updateView({ fieldOrder: order })
  }

  const field = fields.find(item => item.id === editing)
  if (field) {
    const index = fields.indexOf(field)
    const visible = !hidden.includes(field.id)
    const edit = (properties: Partial<Field>) => updateField(field.id, current => ({ ...current, ...properties }))
    const kinds = Object.keys(FIELD_LABELS) as FieldKind[]
    const icons = Object.fromEntries(kinds.map(kind => {
      const KindIcon = itemIcon(undefined, fieldFallback(kind))
      return [kind, <KindIcon size={15} aria-hidden="true"/>]
    }))
    return <section className="field-detail" aria-label={'Свойства поля «' + field.name + '»'} key={field.id}>
      <button type="button" className="button ghost small field-detail-back" onClick={() => setEditing('')}><ArrowLeft size={15}/> Все поля</button>
      <header className="field-detail-header">
        <h3 title={field.name}>{field.name}</h3>
      </header>
      <div className="field-detail-section">
        <TextSetting label="Название поля" value={field.name} maxLength={100} required save={name => edit({ name })}
          accessory={<IconPicker anchored value={field.icon} fallback={fieldFallback(field.kind)} className="field-icon-button field-name-icon" size={18}
            label="Изменить иконку поля" onChange={icon => edit({ icon })}/>}/>
        <Setting label="Тип"><SettingsSelect label="Тип поля" value={field.kind} icons={icons}
          onChange={event => edit({ kind: event.target.value as FieldKind })}>
          {kinds.map(kind => <option value={kind} key={kind}>{FIELD_LABELS[kind]}</option>)}
        </SettingsSelect></Setting>
        <TextSetting label="Описание" value={field.description} maxLength={240} placeholder="Для чего нужно поле" save={description => edit({ description: description || undefined })}/>
      </div>
      <FieldConfiguration key={field.kind} field={field} fields={fields} databases={databases} edit={edit}
        choices={<FieldOptions field={field} updateField={updateField} removeOption={removeOption} optionUses={optionUses} optionActions={optionActions}/>}/>
      <div className="field-detail-section">
        <h4>В этом представлении</h4>
        <ToggleSetting label="Показывать поле" checked={visible} change={checked =>
          updateView({ hiddenFieldIds: checked ? hidden.filter(id => id !== field.id) : [...hidden, field.id] })}/>
        <Setting label="Порядок"><div className="field-detail-order">
          <button type="button" className="icon-button" disabled={index === 0} title="Переместить выше" aria-label="Переместить выше"
            onClick={() => move(field.id, fields[index - 1].id, false)}><ArrowUp size={16}/></button>
          <button type="button" className="icon-button" disabled={index === fields.length - 1} title="Переместить ниже" aria-label="Переместить ниже"
            onClick={() => move(field.id, fields[index + 1].id, true)}><ArrowDown size={16}/></button>
        </div></Setting>
      </div>
      <button type="button" className="button ghost small danger-text" onClick={() => {
        if (confirmDelete !== field.id) { setConfirmDelete(field.id); return }
        fieldAction('delete', field.id, { name: field.name, kind: field.kind })
        setConfirmDelete(''); setEditing('')
      }}><Trash2 size={15}/>{confirmDelete === field.id ? 'Подтвердить удаление поля' : 'Удалить поле'}</button>
    </section>
  }

  return <section className="view-fields-panel" aria-label="Поля представления">
    <div className="settings-group-toolbar">
      <h3>{view.layout === 'form' ? 'Вопросы формы' : 'Поля представления'}</h3>
      {!!results.length && <button type="button" className="button ghost small" onClick={() => {
        const ids = new Set(results.map(field => field.id))
        updateView({ hiddenFieldIds: hasHidden ? hidden.filter(id => !ids.has(id)) : [...new Set([...hidden, ...ids])] })
      }}>{hasHidden ? 'Показать' : 'Скрыть'} {needle ? 'найденные' : 'все'}</button>}
    </div>
    {!!fields.length && <div className="sort-field-search view-field-search"><Search size={15} aria-hidden="true"/>
      <input type="search" aria-label="Поиск по полям" placeholder="Найти поле" value={query} onChange={event => setQuery(event.target.value)} />
      {query && <button type="button" className="icon-button" aria-label="Очистить поиск полей" onClick={() => setQuery('')}><X size={15}/></button>}
    </div>}
    {needle && !results.length && <p className="settings-empty">Поля не найдены.</p>}
    <ul className="view-field-list">
      {results.map(field => {
        const visible = !hidden.includes(field.id)
        const Visibility = visible ? Eye : EyeOff
        const Icon = itemIcon(field.icon, fieldFallback(field.kind))
        return <li key={field.id} data-drop={drop?.id === field.id ? drop.after ? 'after' : 'before' : undefined}
          onDragOver={event => {
            if (!drag || drag === field.id) return
            event.preventDefault()
            event.stopPropagation()
            event.dataTransfer.dropEffect = 'move'
            const row = event.currentTarget.firstElementChild?.getBoundingClientRect()
            const after = !!row && event.clientY > row.top + row.height / 2
            if (drop?.id !== field.id || drop.after !== after) setDrop({ id: field.id, after })
          }}
          onDragLeave={event => {
            if (drop?.id === field.id && (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget))) setDrop(null)
          }}
          onDrop={event => {
            if (!drag || !drop || drop.id !== field.id || event.dataTransfer.getData(dragType) !== drag) return
            event.preventDefault()
            event.stopPropagation()
            move(drag, field.id, drop.after)
            setDrag('')
            setDrop(null)
          }}>
          <div className="view-field-row" data-visible={visible}>
            <button type="button" className="icon-button view-field-grip" draggable
              aria-label={'Настроить поле «' + field.name + '»'} title="Настроить или перетащить поле"
              onClick={() => setEditing(field.id)}
              onDragStart={event => {
                event.stopPropagation()
                event.dataTransfer.effectAllowed = 'move'
                event.dataTransfer.setData(dragType, field.id)
                setDrag(field.id)
              }}
              onDragEnd={event => { event.stopPropagation(); setDrag(''); setDrop(null) }}>
              <GripVertical size={17} aria-hidden="true" />
            </button>
            <button type="button" className="view-field-open" onClick={() => setEditing(field.id)} aria-label={'Свойства поля «' + field.name + '»'}>
              <Icon size={16} aria-hidden="true"/>
              <span className="view-field-name" title={field.name}>{field.name}<small>{FIELD_LABELS[field.kind]}</small></span>
              <ChevronRight className="view-field-arrow" size={14} aria-hidden="true"/>
            </button>
            <button type="button" className="icon-button view-field-eye"
              aria-label={(visible ? 'Скрыть' : 'Показать') + ' поле «' + field.name + '»'}
              onClick={() => updateView({ hiddenFieldIds: visible ? [...hidden, field.id] : hidden.filter(id => id !== field.id) })}>
              <Visibility size={17} aria-hidden="true" />
            </button>
          </div>
        </li>
      })}
    </ul>
    <NewField add={addField} onAction={fieldAction}/>
  </section>
}

function Setting({ label, children }: { label: string; children: ReactNode }) {
  return <div className="field-setting"><span>{label}</span>{children}</div>
}

function ToggleSetting({ label, checked, change }: { label: string; checked: boolean; change: (checked: boolean) => void }) {
  return <label className="field-setting"><span>{label}</span>
    <input type="checkbox" role="switch" checked={checked} onChange={event => change(event.currentTarget.checked)}/>
  </label>
}

function TextSetting({ label, value = '', placeholder, maxLength, required, save, accessory }: {
  label: string; value?: string; placeholder?: string; maxLength: number; required?: boolean; save: (value: string) => void; accessory?: ReactNode
}) {
  const input = <input key={value} aria-label={label} defaultValue={value} placeholder={placeholder} maxLength={maxLength} onBlur={event => {
      const next = event.currentTarget.value.trim()
      if (required && !next) event.currentTarget.value = value
      else if (next !== value) save(next)
    }} onKeyDown={event => {
      if (event.key === 'Enter' && !event.nativeEvent.isComposing) { event.preventDefault(); event.currentTarget.blur() }
    }}/>
  return accessory ? <div className="field-setting field-setting-input"><span>{label}</span><div className="field-detail-name-row">{accessory}{input}</div></div>
    : <label className="field-setting field-setting-input"><span>{label}</span>{input}</label>
}

function FieldConfiguration({ field, fields, databases, edit, choices }: {
  field: Field; fields: Field[]; databases: Database[]; edit: (changes: Partial<Field>) => void; choices: ReactNode
}) {
  const { kind } = field
  const number = ['number', 'formula', 'rollup'].includes(kind)
  const dates = ['date', 'created-at', 'edited-at'].includes(kind)
  const placeholder = ['text', 'person', 'url', 'email', 'phone', 'place', 'number'].includes(kind)
  return <div className="field-detail-section">
    <h4>Настройки типа</h4>
    {isChoice(kind) && choices}
    {kind === 'text' && <Setting label="Текст в таблице"><SettingsSelect label="Текст в таблице" value={field.wrapText === undefined ? '' : String(field.wrapText)}
      onChange={event => edit({ wrapText: event.target.value === '' ? undefined : event.target.value === 'true' })}>
      <option value="">Как в представлении</option><option value="true">Переносить</option><option value="false">В одну строку</option>
    </SettingsSelect></Setting>}
    {kind === 'checkbox' && <ToggleSetting label="Отмечать в новых записях" checked={field.defaultChecked === true}
      change={defaultChecked => edit({ defaultChecked })}/>}
    {dates && <>
      <Setting label="Формат даты"><SettingsSelect label="Формат даты" value={field.dateFormat ?? ''} onChange={event =>
        edit({ dateFormat: event.target.value === 'iso' ? 'iso' : event.target.value === 'dmy' ? 'dmy' : undefined })}>
        <option value="">По умолчанию</option><option value="dmy">ДД.ММ.ГГГГ</option><option value="iso">ГГГГ-ММ-ДД</option>
      </SettingsSelect></Setting>
      <ToggleSetting label="Показывать время" checked={field.showTime !== false} change={showTime => edit({ showTime })}/>
    </>}
    {kind === 'relation' && <Setting label="Связанная база"><SettingsSelect label="Связанная база" value={field.targetDatabaseId ?? ''}
      onChange={event => edit({ targetDatabaseId: event.target.value || undefined, pairedRelationId: undefined })}>
      <option value="">Выберите базу</option>{databases.map(database => <option key={database.id} value={database.id}>{database.name}</option>)}
    </SettingsSelect></Setting>}
    {kind === 'rollup' && <RollupSettings field={field} fields={fields} databases={databases} edit={edit}/>}
    {kind === 'formula' && <TextSetting label="Выражение" value={field.expression} maxLength={2000}
      placeholder="[Цена] * [Количество]" save={expression => edit({ expression })}/>}
    {number && <>
      <Setting label="Формат числа"><SettingsSelect label="Формат числа" value={field.numberFormat ?? ''} onChange={event =>
        edit({ numberFormat: (event.target.value || undefined) as Field['numberFormat'] })}>
        <option value="">Исходное число</option><option value="number">С разделителями</option><option value="percent">Проценты</option>
        <option value="RUB">Рубли (₽)</option><option value="USD">Доллары ($)</option><option value="EUR">Евро (€)</option>
      </SettingsSelect></Setting>
      <Setting label="Знаков после запятой"><SettingsSelect label="Знаков после запятой" value={field.decimals ?? ''}
        onChange={event => edit({ decimals: event.target.value === '' ? undefined : Number(event.target.value) })}>
        <option value="">Автоматически</option>{Array.from({ length: 9 }, (_, i) => <option key={i} value={i}>{i}</option>)}
      </SettingsSelect></Setting>
    </>}
    {placeholder && <TextSetting label="Подсказка в пустой ячейке" value={field.placeholder} placeholder={kind === 'place' ? '55.7558, 37.6176' : '—'}
      maxLength={120} save={value => edit({ placeholder: value || undefined })}/>}
    {kind === 'files' && <Setting label="Тип новых вложений"><SettingsSelect label="Тип новых вложений" value={field.fileType ?? ''}
      onChange={event => edit({ fileType: (event.target.value || undefined) as Field['fileType'] })}>
      <option value="">Все файлы</option><option value="image">Изображения</option><option value="audio">Аудио</option>
      <option value="video">Видео</option><option value="pdf">PDF</option>
    </SettingsSelect></Setting>}
    {kind === 'button' && <>
      <TextSetting label="Текст кнопки" value={field.buttonLabel} placeholder="Открыть запись" maxLength={60}
        save={buttonLabel => edit({ buttonLabel: buttonLabel || undefined })}/>
      <Setting label="Действие"><span className="field-setting-value">Открыть запись</span></Setting>
    </>}
    {['id', 'created-by', 'edited-by'].includes(kind) && <p className="field-setting-note">Значение заполняется автоматически.</p>}
  </div>
}

function RollupSettings({ field, fields, databases, edit }: { field: Field; fields: Field[]; databases: Database[]; edit: (changes: Partial<Field>) => void }) {
  const relations = fields.filter(item => item.kind === 'relation')
  const targetId = relations.find(item => item.id === field.relationId)?.targetDatabaseId
  const target = databases.find(item => item.id === targetId)
  const operation = field.rollupOperation ?? (field.rollupFieldId ? 'sum' : 'count')
  const choices: [RollupOperation, string][] = [
    ['count', 'Количество записей'], ['filled', 'Количество заполненных'], ['sum', 'Сумма'], ['average', 'Среднее'],
    ['min', 'Минимум'], ['max', 'Максимум'], ['earliest', 'Самая ранняя дата'], ['latest', 'Самая поздняя дата'],
    ['values', 'Список значений'], ['unique', 'Уникальные значения'],
  ]
  const numeric = ['sum', 'average', 'min', 'max'].includes(operation)
  const date = ['earliest', 'latest'].includes(operation)
  const candidates = target?.fields.filter(item => numeric ? ['number', 'formula', 'rollup'].includes(item.kind)
    : date ? ['date', 'created-at', 'edited-at', 'rollup'].includes(item.kind) : item.kind !== 'button') ?? []
  const selected = field.rollupFieldId === target?.sourceTitleFieldId && field.rollupFieldId ? 'title' : field.rollupFieldId
  return <>
    <Setting label="Поле связи"><SettingsSelect label="Поле связи" value={field.relationId ?? ''} onChange={event => {
      const relationId = event.target.value || undefined
      edit({ relationId, rollupFieldId: undefined, rollupOperation: 'count', importedRollup: undefined })
    }}><option value="">Выберите поле</option>{relations.map(item => <option value={item.id} key={item.id}>{item.name}</option>)}</SettingsSelect></Setting>
    <Setting label="Расчёт"><SettingsSelect label="Расчёт" value={operation} onChange={event => {
      const rollupOperation = event.target.value as RollupOperation
      edit({ rollupOperation, rollupFieldId: undefined, importedRollup: undefined })
    }}>
      {operation === 'snapshot' && <option value="snapshot">Сохранённое значение Buildin</option>}
      {choices.map(([value, name]) => <option value={value} key={value}>{name}</option>)}
    </SettingsSelect></Setting>
    {target && operation !== 'count' && operation !== 'snapshot' &&
      <Setting label="Поле для расчёта"><SettingsSelect label="Поле для расчёта" value={selected ?? ''} onChange={event => {
        edit({ rollupFieldId: event.target.value || undefined, importedRollup: undefined })
      }}>
        <option value="">Выберите поле</option>
        {!numeric && !date && <option value="title">{target.titleFieldName || 'Название'}</option>}
        {candidates.map(item => <option value={item.id} key={item.id}>{item.name}</option>)}
      </SettingsSelect></Setting>}
  </>
}

function FieldOptions({ field, updateField, removeOption, optionUses, optionActions }: { field: Field } &
  Pick<Props, 'updateField' | 'removeOption' | 'optionUses' | 'optionActions'>) {
  const [newColor, setNewColor] = useState<OptionColor>('gray')
  const [pendingRemoval, setPendingRemoval] = useState<string | null>(null)
  const [optionError, setOptionError] = useState('')
  const uses = pendingRemoval ? optionUses(field.id, pendingRemoval) : 0
  const options = statusOptions(field)
  return <div className="view-field-options" aria-label="Варианты">
    {options.map((option, index) => <div key={option} className="view-field-option">
      <FieldColor value={optionColor(field, option)} label={'Цвет варианта «' + option + '»'} choose={color =>
        optionActions.change(field, option, option, color)}/>
      <input className="field-option-name" aria-label={'Название варианта «' + option + '»'} defaultValue={option} maxLength={50}
        onBlur={event => {
          const next = event.currentTarget.value.trim()
          if (!next || next !== option && options.includes(next)) {
            event.currentTarget.value = option
            setOptionError(next ? 'Такой вариант уже есть.' : 'Введите название варианта.')
          } else if (next !== option) {
            setOptionError('')
            optionActions.change(field, option, next, optionColor(field, option))
          }
        }} onKeyDown={event => { if (event.key === 'Enter' && !event.nativeEvent.isComposing) event.currentTarget.blur() }}/>
      <button type="button" className="icon-button" disabled={index === 0} title="Поднять вариант"
        aria-label={'Поднять вариант «' + option + '»'} onClick={() => optionActions.reorder(field, option, options[index - 1])}><ArrowUp size={14}/></button>
      <button type="button" className="icon-button" disabled={index === options.length - 1} title="Опустить вариант"
        aria-label={'Опустить вариант «' + option + '»'} onClick={() => optionActions.reorder(field, option, options[index + 1])}><ArrowDown size={14}/></button>
      <button type="button" className="icon-button field-remove-option"
        aria-label={'Удалить вариант «' + option + '»'} title={'Удалить «' + option + '»'}
        onClick={() => setPendingRemoval(option)}><Trash2 size={15} aria-hidden="true" /></button>
    </div>)}
    {pendingRemoval !== null && <div className="field-option-confirm" role="group" aria-label="Подтверждение удаления варианта">
      <p>Удалить «{pendingRemoval}»? {uses > 0 && <>Вариант будет снят с записей и шаблонов, где он выбран ({uses}).</>}</p>
      <button type="button" className="button secondary small" onClick={() => {
        removeOption(field.id, pendingRemoval)
        setPendingRemoval(null)
      }}>Удалить вариант</button>
      <button type="button" className="button ghost small" onClick={() => setPendingRemoval(null)}>Отмена</button>
    </div>}
    <details>
      <summary className="button ghost small"><Plus size={15} aria-hidden="true" /> Добавить вариант</summary>
      <form className="field-form" onSubmit={event => {
        event.preventDefault()
        const form = event.currentTarget
        const data = new FormData(form)
        const option = String(data.get('option') ?? '').trim()
        if (!option || statusOptions(field).includes(option)) {
          setOptionError(option ? 'Такой вариант уже есть.' : 'Введите название варианта.')
          return
        }
        updateField(field.id, current => statusOptions(current).includes(option) ? current : ({
          ...current, options: [...statusOptions(current), option], optionColors: { ...current.optionColors, [option]: newColor },
        }))
        setOptionError('')
        form.reset()
        setNewColor('gray')
        form.closest('details')?.removeAttribute('open')
      }}>
        <label>Новый вариант<input name="option" required maxLength={50} /></label>
        <div className="field-new-color">Цвет <FieldColor value={newColor} label="Цвет нового варианта" choose={setNewColor} /></div>
        <button type="submit" className="button primary small"><Check size={15} aria-hidden="true" /> Добавить</button>
      </form>
    </details>
    {optionError && <p className="error-text" role="alert">{optionError}</p>}
  </div>
}


function FieldColor({ value, label, choose }: { value: OptionColor; label: string; choose: (value: OptionColor) => void }) {
  const id = useId()
  const trigger = useRef<HTMLButtonElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  useAnchoredPopover(trigger, panel, 'start')
  return <div className="field-color-picker">
    <button ref={trigger} type="button" className="option-chip field-color-current" data-color={value}
      popoverTarget={id} aria-label={label + ' · ' + OPTION_COLORS[value]} title={label + ' · ' + OPTION_COLORS[value]} />
    <div ref={panel} id={id} popover="auto" className="popup color-grid field-color-grid field-color-popup" role="group" aria-label={label}>
      {(Object.entries(OPTION_COLORS) as [OptionColor, string][]).map(([id, name]) =>
        <button key={id} type="button" className="option-chip color-tile" data-color={id}
          aria-label={name} title={name} aria-pressed={id === value} onClick={() => {
            choose(id)
            panel.current?.hidePopover()
            trigger.current?.focus({ preventScroll: true })
          }} />)}
    </div>
  </div>
}
