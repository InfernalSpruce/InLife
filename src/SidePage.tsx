import { useRef, type ReactNode } from 'react'
import { usePageScroll } from './pageViewState'
import { Maximize2, X } from 'lucide-react'

export function SidePage({ label, close, open, resize, children, scrollKey }: {
  label: string
  close: () => void
  open: () => void
  resize: ReactNode
  children: ReactNode
  scrollKey?: string
}) {
  const scroll = useRef<HTMLDivElement>(null)
  usePageScroll(scrollKey, scroll, true)
  return <aside className="side-pane" aria-label={label} onKeyDown={event => {
    if (event.key === 'Escape' && !document.querySelector('dialog[open], :popover-open')) close()
  }}>
    {resize}
    <div className="side-pane-scroll" ref={scroll}>
      <header>
        <button className="icon-button" aria-label="Открыть на всю страницу" title="Открыть на всю страницу" onClick={open}><Maximize2 size={17} /></button>
        <button className="icon-button" aria-label="Закрыть правую панель" title="Закрыть" onClick={close}><X size={19} /></button>
      </header>
      {children}
    </div>
  </aside>
}
