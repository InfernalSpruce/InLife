import { Check, ChevronLeft, ChevronRight, Ellipsis, GripVertical, Plus, Trash2 } from 'lucide-react'
import { useId, useRef, useState, type ReactNode } from 'react'
import { dateCellText, dateInputValue, optionColor, OPTION_COLORS, statusOptions, updateDateCellValue, type Cell, type Field, type OptionColor } from './model'
import { useAnchoredPopover } from './useAnchoredPopover'

export function Picker({ label, preview, renderPanel, calendar = false, onOpen, choice = false }: {
  label: string; preview: ReactNode; renderPanel: (close: () => void) => ReactNode; calendar?: boolean; onOpen?: () => void; choice?: boolean
}) {
  const panel = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const id = useId()
  const [open, setOpen] = useState(false)
  useAnchoredPopover(trigger, panel)
  return <div className="cell-picker" data-choice={choice || undefined}>
    <button ref={trigger} className="cell-picker-trigger" type="button" aria-label={label} popoverTarget={id} onClick={() => {
      if (!panel.current?.matches(':popover-open')) { onOpen?.(); setOpen(true) }
    }}>{preview}</button>
    <div ref={panel} id={id} className={'popup cell-picker-panel' + (calendar ? ' date-picker-panel' : '')}
      popover="auto" role="dialog" aria-label={label}
      onToggle={event => { if (!event.currentTarget.matches(':popover-open')) setOpen(false) }}>
      {open && renderPanel(() => panel.current?.hidePopover())}
    </div>
  </div>
}

const keyOf = (date: Date) => new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 10)
const monthName = new Intl.DateTimeFormat('ru', { month: 'long', year: 'numeric' })
const displayDate = (date: string, format: string) => format === 'iso' ? date : date.split('-').reverse().join('.')
const timeOf = (value: string) => /[T ](\d{2}:\d{2})/.exec(value)?.[1] ?? ''

export function DateCell({ field, value, update }: { field: Field; value?: Cell; update: (value: Cell) => void }) {
  const [startValue, endValue = ''] = String(value ?? '').split('|')
  const start = dateInputValue(startValue)
  const end = dateInputValue(endValue)
  const [month, setMonth] = useState(() => start ? new Date(start + 'T12:00:00') : new Date())
  const [format, setFormat] = useState(() => localStorage.getItem('inlife-date-format') ?? 'dmy')
  const [text, setText] = useState<string>()
  const [invalid, setInvalid] = useState(false)
  const currentTime = timeOf(startValue)
  const today = keyOf(new Date())
  const year = month.getFullYear(), monthIndex = month.getMonth()
  const offset = (new Date(year, monthIndex, 1).getDay() + 6) % 7
  function save(date: string, time?: string, finish?: string) {
    setText(undefined)
    setInvalid(false)
    if (date) setMonth(new Date(date + 'T12:00:00'))
    update(updateDateCellValue(value, date, time, finish))
  }
  function parseText() {
    if (text === undefined) return
    const input = text.trim()
    const match = /^(\d{2})\.(\d{2})\.(\d{4})$/.exec(input)
    const parsed = dateInputValue(match ? match[3] + '-' + match[2] + '-' + match[1] : input)
    if (!input || parsed) save(parsed)
    else setInvalid(true)
  }
  return <Picker calendar label={field.name} onOpen={() => {
    setMonth(start ? new Date(start + 'T12:00:00') : new Date())
    setFormat(localStorage.getItem('inlife-date-format') ?? 'dmy')
    setText(undefined)
    setInvalid(false)
  }} preview={start ? dateCellText(value, field.showTime, field.dateFormat ?? format) : <span className="cell-placeholder">Пусто</span>} renderPanel={() => <>
    <input aria-label="Введите дату" placeholder={(field.dateFormat ?? format) === 'iso' ? 'ГГГГ-ММ-ДД' : 'ДД.ММ.ГГГГ'}
      value={text ?? (start ? displayDate(start, field.dateFormat ?? format) : '')} onChange={event => { setText(event.target.value); setInvalid(false) }}
      aria-invalid={invalid || undefined}
      onBlur={parseText} onKeyDown={event => {
        if (event.key === 'Enter' && !event.nativeEvent.isComposing) { event.preventDefault(); event.stopPropagation(); parseText() }
      }} />
    <div className="date-picker-month"><strong>{monthName.format(month)}</strong>
      <button className="icon-button" type="button" aria-label="Предыдущий месяц" onClick={() => setMonth(new Date(year, monthIndex - 1, 1))}><ChevronLeft size={16}/></button>
      <button className="icon-button" type="button" aria-label="Следующий месяц" onClick={() => setMonth(new Date(year, monthIndex + 1, 1))}><ChevronRight size={16}/></button>
    </div>
    <div className="date-picker-grid">
      {['Пн','Вт','Ср','Чт','Пт','Сб','Вс'].map(day => <small key={day}>{day}</small>)}
      {Array.from({ length: 42 }, (_, index) => {
        const date = new Date(year, monthIndex, index + 1 - offset), key = keyOf(date)
        return <button type="button" key={key} className="date-picker-day" data-outside={date.getMonth() !== monthIndex}
          aria-label={displayDate(key, 'dmy')} aria-current={key === today ? 'date' : undefined} aria-pressed={key === start} onClick={() => save(key)}>{date.getDate()}</button>
      })}
    </div>
    {!field.dateFormat && <label className="cell-picker-line">Формат<select value={format} onChange={event => {
      setFormat(event.target.value); localStorage.setItem('inlife-date-format', event.target.value)
    }}><option value="dmy">ДД.ММ.ГГГГ</option><option value="iso">ГГГГ-ММ-ДД</option></select></label>}
    {start && <>
      <label className="cell-picker-line">Дата окончания<input type="date" min={start} value={end} onInput={event => save(start, undefined, event.currentTarget.value)} /></label>
      {field.showTime !== false && <label className="cell-picker-line">Время<input type="time" value={currentTime} onInput={event => save(start, event.currentTarget.value)} /></label>}
    </>}
    <div className="date-picker-footer">
      {start && <button className="button ghost small" type="button" onClick={() => save('')}>Очистить дату</button>}
      {invalid && <small role="alert">Проверьте дату.</small>}
    </div>
  </>} />
}

export type OptionActions = {
  change: (field: Field, option: string, name: string, color: OptionColor) => void
  remove: (field: Field, option: string) => void
  reorder: (field: Field, source: string, target: string) => void
}

export function ChoiceCell({ field, value, update, options }: {
  field: Field; value?: Cell; update: (value: Cell) => void; options?: OptionActions
}) {
  const multiple = field.kind === 'multi-select'
  const chosen = Array.isArray(value) ? value : value ? [String(value)] : []
  const [draft, setDraft] = useState<string[]>([])
  const [query, setQuery] = useState('')
  const [selected, setSelected] = useState<string>()
  const [confirm, setConfirm] = useState(false)
  const [name, setName] = useState('')
  const [shade, setShade] = useState<OptionColor>('gray')
  const [dragged, setDragged] = useState('')
  const chip = (option: string) => <span className="option-chip" data-color={optionColor(field, option)}>{option}</span>
  function pick(option: string, close: () => void) {
    if (multiple) setDraft(items => items.includes(option) ? items.filter(item => item !== option) : [...items, option])
    else { update(option); close() }
    setQuery('')
  }

  return <Picker choice label={field.name} preview={chosen.length ? chosen.map(option => <span key={option}>{chip(option)}</span>) : <span className="cell-placeholder">Пусто</span>} onOpen={() => { setDraft(chosen); setQuery(''); setSelected(undefined) }} renderPanel={close => {
    const selection = multiple ? draft : chosen
    const all = [...new Set([...statusOptions(field), ...chosen])]
    const needle = query.trim().toLocaleLowerCase('ru')
    const filtered = all.filter(item => item.toLocaleLowerCase('ru').includes(needle))
    return <>
    <div className="choice-picker-header"><input type="search" aria-label="Найти вариант" placeholder={options ? 'Найти или создать вариант' : 'Найти вариант'} value={query} onChange={event => setQuery(event.target.value)} />
    {multiple && <button type="button" className="button primary small" aria-label="Применить выбор" onClick={() => { update(draft); close() }}><Check size={16}/></button>}</div>
    <div className="choice-picker-list">{filtered.map(option => <div className="choice-picker-row" key={option}
      onClick={event => { if (event.target === event.currentTarget) pick(option, close) }}
      onDragOver={event => { if (dragged && dragged !== option) event.preventDefault() }}
      onDrop={event => { event.preventDefault(); if (dragged !== option && dragged) options?.reorder(field, dragged, option); setDragged('') }}>
      {options && <button className="icon-button choice-grip" type="button" draggable aria-label={'Перетащить «' + option + '»'}
        onDragStart={event => { event.dataTransfer.setData('text/plain', option); setDragged(option) }}
        onDragEnd={() => setDragged('')}><GripVertical size={15}/></button>}
      <button type="button" className="choice-picker-value" aria-pressed={selection.includes(option)} onClick={() => pick(option, close)}>
        {chip(option)}{selection.includes(option) && <Check size={14} />}</button>
      {options && <button className="icon-button" type="button" aria-label={'Настроить «' + option + '»'} aria-expanded={selected === option}
        onClick={() => { setSelected(selected === option ? undefined : option); setName(option); setShade(optionColor(field, option)); setConfirm(false) }}><Ellipsis size={15}/></button>}
      {options && selected === option && <div className="choice-picker-edit">
        <input aria-label="Название варианта" value={name} onChange={event => setName(event.target.value)} />
        <div className="color-grid field-color-grid">{(Object.entries(OPTION_COLORS) as [OptionColor, string][]).map(([id, label]) =>
          <button key={id} type="button" className="option-chip color-tile" data-color={id} title={label} aria-label={label}
            aria-pressed={shade === id} onClick={() => setShade(id)} />)}</div>
        <button type="button" className="button secondary small" disabled={!name.trim() || name.trim() !== option && all.includes(name.trim())}
          onClick={() => { options.change(field, option, name.trim(), shade); setDraft(items => items.map(item => item === option ? name.trim() : item)); setSelected(undefined) }}>Сохранить</button>
        <button type="button" className="button ghost small danger-text" onClick={() => {
          if (!confirm) { setConfirm(true); return }
          options.remove(field, option); setDraft(items => items.filter(item => item !== option)); setSelected(undefined)
        }}><Trash2 size={14}/>{confirm ? 'Удалить у всех записей' : 'Удалить'}</button>
      </div>}
    </div>)}</div>
    {options && query.trim() && !all.includes(query.trim()) && <button type="button" className="button ghost small" onClick={() => {
      const option = query.trim()
      options.change(field, '', option, 'gray')
      pick(option, close)
    }}><Plus size={14}/> Создать «{query.trim()}»</button>}
    </>
  }} />
}
