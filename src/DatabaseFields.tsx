import { SettingsSelect } from './SettingsSelect'
import { ArrowDown, ArrowUp, Check, Eye, EyeOff, GripVertical, Plus, Search, Trash2, X } from 'lucide-react'
import { NewField, type FieldAction } from './NewField'
import { useState } from 'react'
import { IconPicker, itemIcon } from './IconPicker'
import { FIELD_LABELS, fieldFallback, isChoice, OPTION_COLORS, optionColor, statusOptions, type Database, type Field, type FieldKind, type OptionColor, type TableView } from './model'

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
}

const dragType = 'application/x-listva-field'

export function DatabaseFields({ fields, databases, view, updateView, addField, fieldAction, updateField, removeOption, optionUses }: Props) {
  const [editing, setEditing] = useState<string | null>(null)
  const [drag, setDrag] = useState('')
  const [drop, setDrop] = useState<{ id: string; after: boolean } | null>(null)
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
        const index = fields.indexOf(field)
        const visible = !hidden.includes(field.id)
        const Visibility = visible ? Eye : EyeOff
        const Icon = itemIcon(field.icon, fieldFallback(field.kind))
        const expanded = editing === field.id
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
            <button type="button" className="icon-button view-field-grip" draggable aria-expanded={expanded}
              aria-label={'Настроить поле «' + field.name + '»'} title="Настроить или перетащить поле"
              onClick={() => { setEditing(expanded ? null : field.id) }}
              onDragStart={event => {
                event.stopPropagation()
                event.dataTransfer.effectAllowed = 'move'
                event.dataTransfer.setData(dragType, field.id)
                setDrag(field.id)
              }}
              onDragEnd={event => { event.stopPropagation(); setDrag(''); setDrop(null) }}>
              <GripVertical size={17} aria-hidden="true" />
            </button>
            <Icon size={16} aria-hidden="true" />
            <span className="view-field-name" title={field.name}>{field.name}</span>
            <button type="button" className="icon-button view-field-eye"
              aria-label={(visible ? 'Скрыть' : 'Показать') + ' поле «' + field.name + '»'}
              onClick={() => updateView({ hiddenFieldIds: visible ? [...hidden, field.id] : hidden.filter(id => id !== field.id) })}>
              <Visibility size={17} aria-hidden="true" />
            </button>
          </div>
          {expanded && <div className="view-field-edit" key={field.id}>
            <form className="field-form" onSubmit={event => {
              event.preventDefault()
              const name = String(new FormData(event.currentTarget).get('name') ?? '').trim()
              if (!name) return
              if (name !== field.name) updateField(field.id, current => ({ ...current, name }))
              setEditing(null)
            }}>
              <label>Название поля<input name="name" defaultValue={field.name} required /></label>
              <button type="submit" className="icon-button" aria-label="Готово — сохранить настройки поля" title="Сохранить и закрыть настройки поля"><Check size={17} /></button>
            </form>
            <div className="view-field-actions">
              <span>{FIELD_LABELS[field.kind]}</span>
              <IconPicker value={field.icon} fallback={fieldFallback(field.kind)} label="Изменить иконку поля"
                onChange={icon => updateField(field.id, current => ({ ...current, icon }))} />
              <button type="button" className="icon-button" disabled={index === 0} title="Переместить выше" aria-label="Переместить выше"
                onClick={() => move(field.id, fields[index - 1].id, false)}><ArrowUp size={16} /></button>
              <button type="button" className="icon-button" disabled={index === fields.length - 1} title="Переместить ниже" aria-label="Переместить ниже"
                onClick={() => move(field.id, fields[index + 1].id, true)}><ArrowDown size={16} /></button>
            </div>
            {field.kind === 'date' && <label className="field-icon-setting date-time-setting">Показывать время
              <input type="checkbox" checked={field.showTime !== false} onChange={event => {
                const showTime = event.target.checked
                updateField(field.id, current => ({ ...current, showTime }))
              }}/>
            </label>}
            {field.kind === 'relation' && <label>Связанная база<SettingsSelect value={field.targetDatabaseId ?? ''} onChange={event => {
              const targetDatabaseId = event.target.value || undefined
              updateField(field.id, current => ({ ...current, targetDatabaseId }))
            }}><option value="">Выберите базу</option>{databases.map(database => <option key={database.id} value={database.id}>{database.name}</option>)}</SettingsSelect></label>}
            {field.kind === 'formula' && <label>Выражение<input value={field.expression ?? ''} placeholder="[Цена] * [Количество]"
              onChange={event => { const expression = event.target.value; updateField(field.id, current => ({ ...current, expression })) }}/></label>}
            {field.kind === 'rollup' && <RollupSettings field={field} fields={fields} databases={databases} update={updateField}/>}
            {isChoice(field.kind) && <FieldOptions field={field} updateField={updateField} removeOption={removeOption} optionUses={optionUses} />}
          </div>}
        </li>
      })}
    </ul>
    <NewField add={addField} onAction={fieldAction}/>
  </section>
}

function RollupSettings({ field, fields, databases, update }: { field: Field; fields: Field[]; databases: Database[]; update: Props['updateField'] }) {
  const relations = fields.filter(item => item.kind === 'relation')
  const targetId = relations.find(item => item.id === field.relationId)?.targetDatabaseId
  const numbers = databases.find(item => item.id === targetId)?.fields.filter(item => item.kind === 'number') ?? []
  return <>
    <label>Поле связи<SettingsSelect value={field.relationId ?? ''} onChange={event => {
      const relationId = event.target.value || undefined
      update(field.id, current => ({ ...current, relationId, rollupFieldId: undefined }))
    }}><option value="">Выберите поле</option>{relations.map(item => <option value={item.id} key={item.id}>{item.name}</option>)}</SettingsSelect></label>
    {!!targetId && <label>Расчёт<SettingsSelect value={field.rollupFieldId ?? ''} onChange={event => {
      const rollupFieldId = event.target.value || undefined
      update(field.id, current => ({ ...current, rollupFieldId }))
    }}><option value="">Количество записей</option>{numbers.map(item => <option value={item.id} key={item.id}>Сумма · {item.name}</option>)}</SettingsSelect></label>}
  </>
}

function FieldOptions({ field, updateField, removeOption, optionUses }: { field: Field } &
  Pick<Props, 'updateField' | 'removeOption' | 'optionUses'>) {
  const [newColor, setNewColor] = useState<OptionColor>('gray')
  const [pendingRemoval, setPendingRemoval] = useState<string | null>(null)
  const [optionError, setOptionError] = useState('')
  const uses = pendingRemoval ? optionUses(field.id, pendingRemoval) : 0
  return <div className="view-field-options">
    <h3>Варианты</h3>
    {statusOptions(field).map(option => <div key={option} className="view-field-option">
      <span className="option-chip" data-color={optionColor(field, option)}>{option}</span>
      <FieldColor value={optionColor(field, option)} label={'Цвет варианта «' + option + '»'} choose={color => {
        updateField(field.id, current => ({ ...current, optionColors: { ...current.optionColors, [option]: color } }))
      }} />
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
        {optionError && <p className="error-text" role="alert">{optionError}</p>}
      </form>
    </details>
  </div>
}


function FieldColor({ value, label, choose }: { value: OptionColor; label: string; choose: (value: OptionColor) => void }) {
  return <details className="field-color-picker">
    <summary className="option-chip field-color-current" data-color={value}
      aria-label={label + ' · ' + OPTION_COLORS[value]} title={label + ' · ' + OPTION_COLORS[value]} />
    <div className="color-grid field-color-grid" role="group" aria-label={label}>
      {(Object.entries(OPTION_COLORS) as [OptionColor, string][]).map(([id, name]) =>
        <button key={id} type="button" className="option-chip color-tile" data-color={id}
          aria-label={name} title={name} aria-pressed={id === value} onClick={event => {
            const details = event.currentTarget.closest('details')
            choose(id)
            if (details) { details.open = false; details.querySelector('summary')?.focus() }
          }} />)}
    </div>
  </details>
}
