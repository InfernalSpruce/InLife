import { ChevronLeft, ChevronRight, Copy, Download, Eye, Link2, SlidersHorizontal, Trash2 } from 'lucide-react'
import { useRef, useState, type RefObject } from 'react'
import type { TableView } from './model'
import { useAnchoredPopover } from './useAnchoredPopover'
import { layouts } from './ViewSettings'
import { IconPicker } from './IconPicker'

export type ViewActions = {
  update: (id: string, changes: Partial<Omit<TableView, 'id'>>) => void
  configure: (id: string, anchor: HTMLButtonElement) => void
  copy: (id: string) => void
  canCopy?: (id: string) => boolean
  exportCsv?: { id: string; run: () => void }
  exportRecords?: { id: string; run: () => void }
  duplicate: (id: string) => void
  remove?: (id: string) => void
}

export function ViewQuickMenu({ view, id, trigger, actions, beforeConfigure }: {
  view: TableView
  id: string
  trigger: RefObject<HTMLButtonElement | null>
  actions: ViewActions
  beforeConfigure?: () => HTMLButtonElement | null | undefined
}) {
  const popup = useRef<HTMLDivElement>(null)
  const displayButton = useRef<HTMLButtonElement>(null)
  const backButton = useRef<HTMLButtonElement>(null)
  const cancelling = useRef(false)
  const dirtyName = useRef(false)
  const [display, setDisplay] = useState(false)
  const [name, setName] = useState(view.name)
  const layout = view.layout ?? 'table'
  const { name: layoutName, icon: Icon } = layouts[layout]
  useAnchoredPopover(trigger, popup)

  function rename() {
    if (cancelling.current || !dirtyName.current) return
    dirtyName.current = false
    const trimmed = name.trim()
    if (trimmed !== view.name) actions.update(view.id, { name: trimmed })
  }
  function run(action: () => void) {
    popup.current?.hidePopover()
    action()
  }
  const toggle = (label: string, field: 'showSourceTitle' | 'verticalLines' | 'showIcons' | 'wrapContent' | 'showRowNumbers', checked: boolean) =>
    <label className="view-quick-switch">{label}<input type="checkbox" role="switch" checked={checked}
      onChange={event => actions.update(view.id, { [field]: event.currentTarget.checked })}/></label>

  return <div id={id} ref={popup} popover="auto" className="popup view-quick-menu" role="dialog"
    aria-label={'Действия вида «' + (view.name || layoutName) + '»'}
    onBeforeToggle={event => {
      if (event.newState === 'open') { setName(view.name); cancelling.current = false; dirtyName.current = false; setDisplay(false) }
    }}
    onKeyDown={event => {
      if (event.key !== 'Escape' || popup.current?.querySelector('.anchored-icon-picker:popover-open')) return
      if (display) {
        event.preventDefault()
        event.stopPropagation()
        setDisplay(false)
        requestAnimationFrame(() => displayButton.current?.focus())
      } else cancelling.current = true
    }}>
    {display ? <>
      <button ref={backButton} className="view-quick-action view-quick-back" type="button" onClick={() => {
        setDisplay(false)
        requestAnimationFrame(() => displayButton.current?.focus())
      }}><ChevronLeft size={16}/> <span>Отображение</span></button>
      {toggle('Название базы данных', 'showSourceTitle', view.showSourceTitle !== false)}
      {['table', 'board', 'gallery', 'calendar', 'list', 'feed'].includes(layout) && toggle('Иконки страниц', 'showIcons', view.showIcons !== false)}
      {['table', 'board', 'gallery'].includes(layout) && toggle('Автовысота строк', 'wrapContent', layout === 'table' ? !!view.wrapContent : view.wrapContent !== false)}
      {layout === 'table' && <>
        {toggle('Вертикальные линии', 'verticalLines', view.verticalLines !== false)}
        {toggle('Номера строк', 'showRowNumbers', !!view.showRowNumbers)}
      </>}
    </> : <>
      <form className="view-quick-name" onSubmit={event => {
        event.preventDefault()
        rename()
        popup.current?.hidePopover()
      }}>
        <IconPicker anchored value={view.icon?.startsWith('image:') ? undefined : view.icon} fallback="table" defaultIcon={Icon}
          allowImage={false} size={17} label="Изменить иконку вида" onChange={icon => actions.update(view.id, { icon })}
          onReset={() => actions.update(view.id, { icon: undefined })}/>
        <input aria-label="Название вида" maxLength={60} value={name} placeholder={layoutName}
          onChange={event => { dirtyName.current = true; setName(event.currentTarget.value) }} onBlur={rename} />
      </form>
      <button ref={displayButton} className="view-quick-action" type="button" onClick={() => {
        setDisplay(true)
        requestAnimationFrame(() => backButton.current?.focus())
      }}><Eye size={16}/><span>Отображение</span><ChevronRight size={14}/></button>
      <button className="view-quick-action" type="button" onClick={() => run(() => {
        const anchor = beforeConfigure?.() ?? trigger.current
        if (anchor) actions.configure(view.id, anchor)
      })}><SlidersHorizontal size={16}/><span>Настройка вида</span><small>{layoutName}</small><ChevronRight size={14}/></button>
      <hr/>
      {actions.exportCsv?.id === view.id && <button className="view-quick-action" type="button"
        onClick={() => run(() => actions.exportCsv?.run())}><Download size={16}/><span>Скачать CSV</span></button>}
      {actions.exportRecords?.id === view.id && <button className="view-quick-action" type="button"
        onClick={() => run(() => actions.exportRecords?.run())}><Download size={16}/><span>Экспорт страниц записей</span></button>}
      <button className="view-quick-action" type="button" disabled={actions.canCopy?.(view.id) === false}
        title={actions.canCopy?.(view.id) === false ? 'Этот вид существует только в текущем сеансе' : undefined}
        onClick={() => run(() => actions.copy(view.id))}>
        <Link2 size={16}/><span>Копировать ссылку на вид</span>
      </button>
      <button className="view-quick-action" type="button" onClick={() => run(() => actions.duplicate(view.id))}>
        <Copy size={16}/><span>Дублировать вид</span>
      </button>
      <button className="view-quick-action danger-text" type="button" disabled={!actions.remove}
        title={actions.remove ? undefined : 'В базе должен остаться хотя бы один вид'}
        onClick={() => run(() => actions.remove?.(view.id))}><Trash2 size={16}/><span>Удалить</span></button>
    </>}
  </div>
}
