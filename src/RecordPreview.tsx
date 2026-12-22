import { DismissibleDialog } from './DismissibleDialog'
import type { FieldContext } from './fieldValues'
import { fieldFallback } from './model'
import { useEffect, useRef, useState, type ComponentProps, type ReactNode } from 'react'
import { Maximize2, X } from 'lucide-react'
import type { OptionActions } from './CellPickers'
import { EditableCell } from './DatabaseTable'
import { SidePage } from './SidePage'
import { usePageScroll } from './pageViewState'
import { Editor } from './Editor'
import { itemIcon } from './IconPicker'
import type { Cell, Field, Page, Row } from './model'

export function RecordPreview({ page, row, fields, hiddenIds, context, scope, theme, mode, close, navigate, updatePage, updateCell, optionActions, resize, editorProps, scrollKey }: {
  page: Page
  row: Row
  fields: Field[]
  hiddenIds: string[]
  context: FieldContext
  scope: string
  theme: 'light' | 'dark'
  mode: 'side' | 'center'
  close: () => void
  navigate: () => void
  updatePage: (update: (page: Page) => Page) => void
  updateCell: (fieldId: string, value: Cell) => void
  optionActions?: OptionActions
  resize: ReactNode
  scrollKey?: string
  editorProps: Pick<ComponentProps<typeof Editor>, 'getPage' | 'updateIcon' | 'renderDatabase' | 'renderPageLink'>
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  usePageScroll(mode === 'center' ? scrollKey : undefined, dialog, true)
  const [error, setError] = useState('')
  useEffect(() => {
    const element = dialog.current
    if (mode === 'center' && element && !element.open) element.showModal()
  }, [mode])
  const Icon = itemIcon(page.icon)

  const content = <>
    <textarea rows={1} className="record-preview-title" aria-label="Название записи" placeholder="Без названия" value={page.title}
      onChange={event => {
        const title = event.target.value.replace(/\n/g, '')
        updatePage(current => ({ ...current, title }))
      }} />
    {!!fields.length && <section className="record-properties" aria-label="Свойства записи">
      {[false, true].map(hidden => {
        const properties = fields.filter(field => hiddenIds.includes(field.id) === hidden).map(field => <div className="record-property" key={field.id}><span className="record-property-name">{(() => { const Icon = itemIcon(field.icon, fieldFallback(field.kind)); return field.kind !== 'date' || (field.icon && field.icon !== 'date') ? <Icon size={15} aria-hidden="true" /> : null })()}<span className="property-label" title={field.name}>{field.name}</span></span>
        <EditableCell context={context} field={field} value={row.cells[field.id]} options={optionActions} update={value => updateCell(field.id, value)} />
      </div>)
        return hidden ? properties.length > 0 && <details key="hidden" className="record-hidden-properties"><summary>Скрытые поля ({properties.length})</summary>{properties}</details> : properties
      })}
    </section>}
    {error && <p role="alert" className="error-text">{error}</p>}
    <Editor page={page} scope={scope} theme={theme} {...editorProps} onError={setError}
      onChange={blocks => updatePage(current => ({ ...current, blocks }))} />
  </>
  if (mode === 'side') return <SidePage scrollKey={scrollKey} label="Просмотр записи" resize={resize} close={close} open={navigate}>{content}</SidePage>
  return <DismissibleDialog ref={dialog} onClose={close} className="cloud-dialog record-preview record-preview-center" aria-label="Просмотр записи">
    <header>
      <Icon aria-hidden="true" size={23} />
      <button className="icon-button" aria-label="Открыть на всю страницу" title="Открыть на всю страницу" onClick={navigate}><Maximize2 size={17} /></button>
      <button className="icon-button" aria-label="Закрыть запись" onClick={() => dialog.current?.close()}><X size={19} /></button>
    </header>
    {content}
  </DismissibleDialog>
}
