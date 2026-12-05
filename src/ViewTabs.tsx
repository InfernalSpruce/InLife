import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { ChevronDown, Ellipsis } from 'lucide-react'
import type { TableView } from './model'
import { ViewQuickMenu, type ViewActions } from './ViewQuickMenu'
import { layouts } from './ViewSettings'

export function ViewTabs({ views, active, select, actions, createView }: {
  views: TableView[]
  active: string
  select: (id: string) => void
  actions: ViewActions
  createView?: ReactNode
}) {
  const bar = useRef<HTMLDivElement>(null)
  const create = useRef<HTMLDivElement>(null)
  const ruler = useRef<HTMLDivElement>(null)
  const more = useRef<HTMLDivElement>(null)
  const moreButton = useRef<HTMLButtonElement>(null)
  const [opened, setOpened] = useState(false)
  const [visible, setVisible] = useState(0)

  useLayoutEffect(() => {
    const row = bar.current
    const measure = ruler.current
    if (!row || !measure) return
    let disposed = false
    const fit = () => {
      if (disposed) return
      const widths = Array.from(measure.children, element => element.getBoundingClientRect().width)
      const trigger = widths.pop() ?? 0
      const slot = create.current
      const available = row.clientWidth - (slot ? slot.getBoundingClientRect().width + (parseFloat(getComputedStyle(slot).marginInlineStart) || 0) : 0)
      if (widths.reduce((sum, width) => sum + width, 0) <= available) {
        setVisible(widths.length)
        return
      }
      let used = trigger
      const firstHidden = widths.findIndex(width => {
        used += width
        return used > available
      })
      setVisible(firstHidden < 0 ? widths.length : firstHidden)
    }
    fit()
    const observer = new ResizeObserver(fit)
    observer.observe(row)
    observer.observe(measure)
    if (create.current) observer.observe(create.current)
    void document.fonts.ready.then(fit)
    return () => { disposed = true; observer.disconnect() }
  }, [views, active])

  const hidden = views.slice(visible)
  useEffect(() => {
    if (!opened) return
    if (!hidden.length) { setOpened(false); return }
    const closeOutside = (event: PointerEvent) => {
      if (event.target instanceof Node && !more.current?.contains(event.target)) setOpened(false)
    }
    document.addEventListener('pointerdown', closeOutside)
    return () => document.removeEventListener('pointerdown', closeOutside)
  }, [opened, hidden.length])

  function closeOverflow() {
    setOpened(false)
    moreButton.current?.focus({ preventScroll: true })
    return moreButton.current
  }

  return <div ref={bar} className="view-tabs" role="group" aria-label="Представления базы">
    <div ref={ruler} className="view-tab-ruler" aria-hidden="true">
      {views.map(view => {
        const layout = layouts[view.layout ?? 'table']
        const Icon = layout.icon
        return <span className="view-tab" key={view.id}>
          <span className="view-tab-icon"><Icon size={15}/></span>
          <span className="view-tab-label"><span>{view.name || layout.name}</span>{view.id === active && <ChevronDown size={12}/>}</span>
        </span>
      })}
      <span className="view-more"><Ellipsis size={18}/></span>
    </div>
    {views.slice(0, visible).map(view => <ViewTab key={view.id} view={view} active={view.id === active} select={select} actions={actions}/>)}
    {!!hidden.length && <div ref={more} className="popover view-overflow" onKeyDown={event => {
      if (event.key === 'Escape' && opened && !more.current?.querySelector(':popover-open')) {
        event.stopPropagation()
        closeOverflow()
      }
    }}>
      <button ref={moreButton} type="button" className="view-more" aria-label="Другие представления" aria-expanded={opened}
        onClick={() => setOpened(value => !value)} data-active={hidden.some(view => view.id === active)}><Ellipsis size={18} aria-hidden="true"/></button>
      {opened && <div className="popup view-overflow-list">
        {hidden.map(view => <ViewTab key={view.id} view={view} active={view.id === active} overflow
          select={id => { select(id); closeOverflow() }} actions={actions} beforeConfigure={closeOverflow}/>)}
      </div>}
    </div>}
    {createView && <div ref={create} className="view-create-slot">{createView}</div>}
  </div>
}

function ViewTab({ view, active, select, actions, overflow = false, beforeConfigure }: {
  view: TableView
  active: boolean
  select: (id: string) => void
  actions: ViewActions
  overflow?: boolean
  beforeConfigure?: () => HTMLButtonElement | null
}) {
  const id = useId()
  const icon = useRef<HTMLButtonElement>(null)
  const layout = layouts[view.layout ?? 'table']
  const Icon = layout.icon
  const name = view.name || layout.name
  return <div className={'view-tab' + (overflow ? ' view-tab-overflow' : '')} data-active={active}>
    <button ref={icon} type="button" className="view-tab-icon" aria-label={'Действия вида «' + name + '»'}
      aria-haspopup="dialog" popoverTarget={id}><Icon size={15} aria-hidden="true"/></button>
    <button type="button" className="view-tab-label" aria-pressed={active} title={name}
      aria-haspopup={active ? 'dialog' : undefined} popoverTarget={active ? id : undefined}
      onClick={active ? undefined : event => {
        event.preventDefault()
        select(view.id)
      }}>
      <span>{name}</span>{active && <ChevronDown size={12} aria-hidden="true"/>}
    </button>
    <ViewQuickMenu view={view} id={id} trigger={icon} actions={actions} beforeConfigure={beforeConfigure}/>
  </div>
}
