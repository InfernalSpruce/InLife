import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { X } from 'lucide-react'
import type { Cell, Field } from './model'
import { multipleValues, type BatchMode } from './recordBatch'

const modes: [BatchMode, string][] = [
  ['replace', 'Заменить значение'], ['add', 'Добавить к существующим'], ['remove', 'Убрать выбранные'], ['clear', 'Очистить поле'],
]

export function BulkRecordEditor({ fields, count, close, save, renderCell }: {
  fields: Field[]; count: number; close: () => void
  save: (field: Field, mode: BatchMode, value?: Cell) => void
  renderCell: (field: Field, value: Cell | undefined, change: (value: Cell) => void) => ReactNode
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [fieldId, setFieldId] = useState(fields[0]?.id ?? '')
  const field = fields.find(item => item.id === fieldId)
  const [mode, setMode] = useState<BatchMode>(() => field && multipleValues(field) ? 'add' : 'replace')
  const [value, setValue] = useState<Cell>()
  const ready = !!field && (mode === 'clear' || (value !== undefined && value !== '' && (!Array.isArray(value) || !!value.length)))
  useLayoutEffect(() => { dialog.current?.showModal() }, [])
  return <dialog ref={dialog} className="cloud-dialog bulk-record-dialog" aria-label="Изменить свойство записей"
    onCancel={event => {
      if (event.target !== event.currentTarget) return
      event.preventDefault()
      close()
    }}>
    <div className="dialog-top">
      <h2>Изменить свойство</h2>
      <button className="icon-button" type="button" aria-label="Закрыть" onClick={close}><X size={17}/></button>
    </div>
    <p className="share-note">Выбрано записей: {count}</p>
    <form onSubmit={event => {
      event.preventDefault()
      if (field && ready) save(field, mode, value)
    }}>
      <label>Свойство<select aria-label="Свойство" value={fieldId} onChange={event => {
        const selected = fields.find(item => item.id === event.target.value)
        setFieldId(event.target.value)
        setMode(selected && multipleValues(selected) ? 'add' : 'replace')
        setValue(undefined)
      }}>{fields.map(item => <option value={item.id} key={item.id}>{item.name}</option>)}</select></label>
      {field && <>
        <label>Действие<select aria-label="Действие" value={mode} onChange={event => setMode(event.target.value as BatchMode)}>
          {modes.filter(([id]) => id === 'replace' || id === 'clear' || multipleValues(field)).map(([id, label]) =>
            <option value={id} key={id}>{label}</option>)}
        </select></label>
        {mode !== 'clear' && (field.kind === 'checkbox'
          ? <label>Значение<select aria-label="Значение" value={value === undefined ? '' : String(value)} onChange={event => {
            setValue(event.target.value ? event.target.value === 'true' : undefined)
          }}><option value="">Выберите значение</option><option value="true">Отмечено</option><option value="false">Не отмечено</option></select></label>
          : <div className="bulk-record-value" key={field.id}><span>Значение</span>{renderCell(field, value, setValue)}</div>)}
      </>}
      <div className="bulk-record-actions">
        <button className="button ghost small" type="button" onClick={close}>Отмена</button>
        <button className="button primary small" type="submit" disabled={!ready}>Применить</button>
      </div>
    </form>
  </dialog>
}
