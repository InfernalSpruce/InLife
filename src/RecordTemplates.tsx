import { useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { ChevronDown, Copy, Pencil, Plus, Trash2, X } from 'lucide-react'
import { createPortal } from 'react-dom'
import { Editor } from './Editor'
import { IconPicker, itemIcon } from './IconPicker'
import { PageCover } from './PageMedia'
import { computedKinds } from './fieldValues'
import { type Cell, type Database, type Field, type Page, type RecordTemplate } from './model'
import { useAnchoredPopover } from './useAnchoredPopover'

export type TemplateChange = (update: (database: Database) => Database) => void
type RenderCell = (field: Field, draft: RecordTemplate, update: (value: Cell) => void) => ReactNode

const emptyTemplate = (): RecordTemplate => ({
  id: crypto.randomUUID(), name: '', title: '', icon: 'file', blocks: [{ type: 'paragraph' }], cells: {},
})

export function RecordTemplates({ database, pages, scope, theme, change, create, renderCell }: {
  database: Database; pages: Map<string, Page>; scope: string; theme: 'light' | 'dark'; change: TemplateChange
  create: (template?: RecordTemplate) => void; renderCell: RenderCell
}) {
  const id = useId()
  const trigger = useRef<HTMLButtonElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  const [editing, setEditing] = useState<{ template: RecordTemplate; existing: boolean }>()
  const [templatesOpen, setTemplatesOpen] = useState(false)
  const templates = database.templates ?? []
  useAnchoredPopover(trigger, panel, 'end', true)

  function edit(template: RecordTemplate, existing: boolean) {
    panel.current?.hidePopover()
    setEditing({ template, existing })
  }
  function close() {
    setEditing(undefined)
    requestAnimationFrame(() => trigger.current?.focus({ preventScroll: true }))
  }
  return <>
    <button ref={trigger} className="button primary small template-menu-trigger" type="button" aria-label="Шаблоны записей"
      title="Шаблоны записей" aria-haspopup="dialog" aria-expanded={templatesOpen} popoverTarget={id}><ChevronDown size={16}/></button>
    <div ref={panel} id={id} className="popup record-template-menu" popover="auto" role="dialog" aria-label="Шаблоны записей"
      onToggle={event => setTemplatesOpen(event.newState === 'open')}>
      <button type="button" className="view-menu-item" onClick={() => { panel.current?.hidePopover(); create() }}>
        <Plus size={16}/> <span>Пустая запись</span>
      </button>
      {templates.length > 0 && <ul aria-label="Сохранённые шаблоны">
        {templates.map(template => {
          const Icon = itemIcon(template.icon)
          return <li key={template.id}>
            <button type="button" className="view-menu-item template-apply" aria-label={'Создать по шаблону «' + template.name + '»'}
              onClick={() => { panel.current?.hidePopover(); create(template) }}>
              <Icon size={16} aria-hidden="true"/>
              <span><strong>{template.name}</strong>{database.defaultTemplateId === template.id && <small>По умолчанию</small>}</span>
            </button>
            <button type="button" className="icon-button" aria-label={'Редактировать шаблон «' + template.name + '»'} title="Редактировать"
              onClick={() => edit(template, true)}><Pencil size={15}/></button>
          </li>
        })}
      </ul>}
      <button type="button" className="view-menu-item" onClick={() => edit(emptyTemplate(), false)}>
        <Plus size={16}/> <span>Новый шаблон</span>
      </button>
    </div>
    {editing && createPortal(<RecordTemplateDialog key={editing.template.id} database={database} initial={editing.template}
      existing={editing.existing} pages={pages} scope={scope} theme={theme} close={close} change={change}
      duplicate={template => {
        const base = (template.name.trim() || 'Шаблон') + ' — копия'
        const names = new Set(templates.map(item => item.name))
        let name = base
        for (let suffix = 2; names.has(name); suffix++) name = base + ' ' + suffix
        setEditing({ template: { ...structuredClone(template), id: crypto.randomUUID(), name }, existing: false })
      }} renderCell={renderCell}/>, document.body)}
  </>
}

function RecordTemplateDialog({ database, initial, existing, pages, scope, theme, close, change, duplicate, renderCell }: {
  database: Database; initial: RecordTemplate; existing: boolean; pages: Map<string, Page>; scope: string; theme: 'light' | 'dark'
  close: () => void; change: TemplateChange; duplicate: (draft: RecordTemplate) => void; renderCell: RenderCell
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [draft, setDraft] = useState(initial)
  const [makeDefault, setMakeDefault] = useState(database.defaultTemplateId === initial.id)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [error, setError] = useState('')
  const page: Page = { id: draft.id, parentId: null, databaseIds: [], title: draft.title, icon: draft.icon, blocks: draft.blocks }
  const linkablePages = [...pages.values()]
  const fields = database.fields.filter(field => !computedKinds.has(field.kind) && field.kind !== 'button')
  useLayoutEffect(() => { dialog.current?.showModal() }, [])
  function patch(changes: Partial<RecordTemplate>) { setDraft(value => ({ ...value, ...changes })) }

  function save() {
    const name = draft.name.trim()
    if (!name) { setError('Введите название шаблона.'); return }
    change(current => {
      const templates = current.templates ?? []
      if (existing && !templates.some(template => template.id === draft.id)) return current
      const available = new Set(current.fields.map(field => field.id))
      const cells = Object.fromEntries(Object.entries(draft.cells).filter(([id]) => available.has(id)))
      const saved = { ...draft, name, cells }
      const defaultTemplateId = makeDefault ? draft.id : current.defaultTemplateId === draft.id ? undefined : current.defaultTemplateId
      return { ...current, defaultTemplateId, templates: existing
        ? templates.map(template => template.id === draft.id ? saved : template) : [...templates, saved] }
    })
    close()
  }
  return <dialog ref={dialog} className="cloud-dialog record-template-dialog" aria-label="Редактор шаблона"
    onCancel={event => { if (event.target === event.currentTarget) { event.preventDefault(); close() } }}>
    <div className="dialog-top">
      <div><h2>{existing ? 'Редактировать шаблон' : 'Новый шаблон'}</h2><small>{database.name}</small></div>
      <button type="button" className="icon-button" aria-label="Закрыть" onClick={close}><X size={18}/></button>
    </div>
    <div className="template-dialog-body">
      <label>Название шаблона<input autoFocus maxLength={70} value={draft.name} onChange={event => { patch({ name: event.target.value }); setError('') }}/></label>
      <div className="template-title-settings">
        <IconPicker value={draft.icon} fallback="file" className="icon-button" label="Иконка записи" onChange={icon => patch({ icon })}/>
        <label>Заголовок новой записи<input placeholder="Без названия" value={draft.title} onChange={event => patch({ title: event.target.value })}/></label>
      </div>
      <label className="template-default"><input type="checkbox" checked={makeDefault}
        onChange={event => setMakeDefault(event.target.checked)}/> Шаблон по умолчанию для этой базы</label>
      <PageCover value={draft.cover} position={draft.coverPosition}
        change={cover => patch({ cover, coverPosition: cover === draft.cover ? draft.coverPosition : undefined })}
        changePosition={coverPosition => patch({ coverPosition })}/>
      {!!fields.length && <section className="record-properties" aria-label="Поля шаблона">{fields.map(field => <div key={field.id} className="record-property">
        <span className="record-property-name"><span className="property-label">{field.name}</span></span>
        {renderCell(field, draft, value => setDraft(previous => ({ ...previous, cells: { ...previous.cells, [field.id]: value } })))}
      </div>)}</section>}
      <section className="template-blocks" aria-label="Содержимое шаблона">
        <h3>Содержимое записи</h3>
        <Editor page={page} scope={scope} theme={theme} linkablePages={linkablePages} getPage={id => pages.get(id)}
          onChange={blocks => patch({ blocks })} onError={setError}/>
      </section>
      {error && <p className="error-text" role="alert">{error}</p>}
      {confirmDelete && <div className="template-confirm" role="alert">
        <span>Удалить шаблон «{initial.name}»? Созданные записи останутся в базе.</span>
        <button type="button" className="button ghost small" onClick={() => setConfirmDelete(false)}>Отмена</button>
        <button type="button" className="button ghost small danger-text" onClick={() => {
          change(current => ({ ...current, templates: current.templates?.filter(template => template.id !== initial.id),
            defaultTemplateId: current.defaultTemplateId === initial.id ? undefined : current.defaultTemplateId }))
          close()
        }}>Удалить</button>
      </div>}
    </div>
    <footer className="template-dialog-actions">
      {existing && <>
        <button type="button" className="icon-button" aria-label="Дублировать шаблон" title="Дублировать шаблон" onClick={() => duplicate(draft)}><Copy size={17}/></button>
        <button type="button" className="icon-button danger-text" aria-label="Удалить шаблон" title="Удалить шаблон" onClick={() => setConfirmDelete(true)}><Trash2 size={17}/></button>
      </>}
      <button type="button" className="button primary small" onClick={save}>Сохранить шаблон</button>
    </footer>
  </dialog>
}
