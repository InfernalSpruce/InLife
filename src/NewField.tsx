import { ArrowDownWideNarrow, ArrowLeft, ArrowLeftRight, ArrowRight, ArrowUpWideNarrow, Check, ChevronRight, Copy, EyeOff, ListFilter, Pin, PinOff, Plus, Settings2, Trash2, X } from 'lucide-react'
import { useId, useRef, useState } from 'react'
import { IconPicker, itemIcon } from './IconPicker'
import { FIELD_LABELS, fieldFallback, type Field, type FieldKind } from './model'
import { useAnchoredPopover } from './useAnchoredPopover'

const basic: FieldKind[] = ['text', 'number', 'checkbox', 'select', 'multi-select', 'date', 'person', 'files', 'url', 'email', 'phone', 'place']
const advanced: FieldKind[] = ['formula', 'relation', 'rollup', 'button', 'id', 'created-at', 'created-by', 'edited-at', 'edited-by']

export type FieldAction = 'left' | 'right' | 'asc' | 'desc' | 'filter' | 'hide' | 'pin' | 'duplicate' | 'delete'
type Placement = { beside: string; side: 'left' | 'right' }
export function NewField({ add, compact = false, field, apply, onAction, pinned = false, placement, triggerLabel, onDismiss, primary = false, changeIcon, changeDateTime, configure, sort }: {
  add: (name: string, kind: FieldKind) => string | void
  compact?: boolean
  field?: Field
  apply?: (name: string, kind: FieldKind) => void
  onAction?: (action: FieldAction, id: string, draft: { name: string; kind: FieldKind }) => void
  pinned?: boolean
  placement?: Placement
  triggerLabel?: string
  onDismiss?: () => void
  primary?: boolean
  changeIcon?: (value: string) => void
  changeDateTime?: (value: boolean) => void
  configure?: (anchor: HTMLButtonElement | null) => void
  sort?: { direction: 'asc' | 'desc'; priority: number }
}) {
  const id = useId()
  const trigger = useRef<HTMLButtonElement>(null)
  const popup = useRef<HTMLDivElement>(null)
  const typeTrigger = useRef<HTMLButtonElement>(null)
  const types = useRef<HTMLDivElement>(null)
  const nameInput = useRef<HTMLInputElement>(null)
  const [kind, setKind] = useState<FieldKind>(field?.kind ?? 'text')
  const [confirm, setConfirm] = useState(false)
  const Icon = itemIcon(field?.icon, fieldFallback(kind))
  const Direction = sort?.direction === 'desc' ? ArrowDownWideNarrow : ArrowUpWideNarrow
  useAnchoredPopover(trigger, popup, compact && !field ? 'end' : 'start', true)
  useAnchoredPopover(typeTrigger, types, 'side')

  function openTypes() {
    if (!types.current?.matches(':popover-open') && typeTrigger.current) types.current?.showPopover({ source: typeTrigger.current })
  }

  function close() {
    popup.current?.hidePopover()
    trigger.current?.focus({ preventScroll: true })
  }

  function run(action: FieldAction) {
    if (!field && action === 'delete') { close(); return }
    if (action === 'delete' && !confirm) { setConfirm(true); return }
    const name = nameInput.current?.value.trim() || field?.name || 'Новое поле'
    if (field && action !== 'delete') apply?.(name, kind)
    const id = field?.id ?? add(name, kind)
    if (id) onAction?.(action, id, { name, kind })
    close()
  }
  const actions = [
    { id: 'left', title: 'Вставить слева', Icon: ArrowLeft }, { id: 'right', title: 'Вставить справа', Icon: ArrowRight },
    { id: 'asc', title: 'По возрастанию', Icon: ArrowDownWideNarrow }, { id: 'desc', title: 'По убыванию', Icon: ArrowUpWideNarrow },
    { id: 'filter', title: 'Фильтр', Icon: ListFilter }, { id: 'hide', title: 'Скрыть', Icon: EyeOff },
    { id: 'pin', title: pinned ? 'Открепить столбец' : 'Закрепить столбец', Icon: pinned ? PinOff : Pin },
    { id: 'duplicate', title: 'Создать копию', Icon: Copy }, { id: 'delete', title: confirm ? 'Удалить поле и его значения' : 'Удалить', Icon: Trash2 },
  ] as const

  return <>
    {field && compact && changeIcon && <IconPicker portal value={field.icon} fallback={fieldFallback(field.kind)}
      className="column-icon-trigger" size={16} label={'Изменить иконку столбца «' + field.name + '»'} onChange={changeIcon}/>}
    <button ref={trigger} className={field ? 'column-title field-menu-trigger' : compact ? 'icon-button add-column-button' : 'button ghost small view-field-add'}
      type="button" aria-label={triggerLabel ?? 'Добавить поле'} title={field?.description ? field.name + '\n' + field.description : field?.name ?? triggerLabel ?? 'Добавить поле'} popoverTarget={id}
      onClick={() => {
        if (popup.current?.matches(':popover-open')) return
        setKind(field?.kind ?? 'text')
        setConfirm(false)
        if (nameInput.current) nameInput.current.value = field?.name ?? ''
        requestAnimationFrame(() => { nameInput.current?.focus({ preventScroll: true }); nameInput.current?.select() })
      }}>{field ? <>
        <span className="column-field-heading">
          {(!compact || !changeIcon) && <span className="column-field-icon"><Icon size={16} aria-hidden="true"/></span>}
          <span className="column-field-label">{field.name}</span>
        </span>
        {sort && <span className="column-sort" aria-hidden="true" title={(sort.direction === 'asc' ? 'По возрастанию' : 'По убыванию') + ', приоритет ' + sort.priority}>
          <Direction size={13}/><small>{sort.priority}</small>
        </span>}
      </> : <><Plus size={16} aria-hidden="true"/>{!compact && ' Добавить поле'}</>}</button>
    <div ref={popup} id={id} className="popup new-field-popover" popover="auto" role="dialog" onToggle={event => {
      if (!event.currentTarget.matches(":popover-open")) onDismiss?.()
    }} aria-label={field ? 'Настройки поля' : 'Создание поля'}>
      <form onSubmit={event => {
        if (event.target !== event.currentTarget) return
        event.preventDefault()
        const name = nameInput.current?.value.trim()
        if (!name) { nameInput.current?.focus(); return }
        if (field) apply?.(name, kind)
        else add(name, kind)
        close()
      }}>
        <div className="field-menu-heading"><label className="new-field-name">{!changeIcon && <Icon size={16}/>}<input ref={nameInput} aria-label="Название поля"
          placeholder={placement ? 'Название нового столбца' : 'Название поля'} required maxLength={100}/></label>
          <button type="button" className="icon-button" aria-label="Закрыть настройки поля"
            popoverTarget={id} popoverTargetAction="hide"><X size={15}/></button>
        </div>

        {changeIcon && <div className="field-icon-setting">
          <span>Иконка столбца</span><IconPicker portal value={field?.icon} fallback={fieldFallback(kind)} label={'Иконка столбца «' + field?.name + '»'} onChange={changeIcon}/>
        </div>}
        {field?.kind === 'date' && kind === 'date' && changeDateTime && <label className="field-icon-setting date-time-setting">
          Показывать время<input type="checkbox" checked={field.showTime !== false} onChange={event => changeDateTime(event.target.checked)}/>
        </label>}
        {!primary && <><button ref={typeTrigger} type="button" className="new-field-type view-menu-item"
          popoverTarget={id + '-types'} popoverTargetAction="show" onPointerEnter={event => {
            if (event.pointerType === 'mouse') openTypes()
          }}><ArrowLeftRight size={15}/> <span>Изменить тип</span><span className="field-current-type"><small>{FIELD_LABELS[kind]}</small><ChevronRight size={14}/></span></button>
        <div ref={types} id={id + '-types'} className="popup settings-select-options field-types" popover="auto" role="listbox" aria-label="Тип поля">
          {([['Основные', basic], ['Дополнительные', advanced]] as const).map(([label, kinds]) => <section key={String(label)} aria-label={String(label)}>
            <h4>{label}</h4>
            {kinds.map(type => {
              const TypeIcon = itemIcon(undefined, fieldFallback(type))
              return <button key={type} type="button" role="option" aria-selected={kind === type} onClick={() => {
                setKind(type)
                types.current?.hidePopover()
                typeTrigger.current?.focus({ preventScroll: true })
              }}><TypeIcon size={16}/><span>{FIELD_LABELS[type]}</span>{type === kind && <Check size={15}/>}</button>
            })}
          </section>)}
        </div>
        </>}
        {field && configure && <button type="button" className="view-menu-item field-configure" onClick={() => {
          apply?.(nameInput.current?.value.trim() || field.name, kind)
          close()
          configure(trigger.current)
        }}><Settings2 size={16}/> <span>Свойства поля</span><ChevronRight size={14}/></button>}
        {onAction && <div className="field-menu-actions">{actions.filter(action => !primary || !['left','hide','delete'].includes(action.id)).map(({ id, title, Icon }) =>
          <button key={id} type="button" className={'view-menu-item' + (id === 'delete' ? ' danger-text' : '')}
            data-action={id} onClick={() => run(id)}><Icon size={16}/><span>{title}</span></button>)}</div>}
        <button className="button primary small" type="submit">{field ? 'Сохранить' : 'Создать поле'}</button>
      </form>
    </div>
  </>
}
