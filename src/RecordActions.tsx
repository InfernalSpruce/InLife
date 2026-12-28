import { CheckSquare, Copy, Ellipsis, ExternalLink, Link2, PanelRight, Plus, Trash2 } from 'lucide-react'
import { useId, useLayoutEffect, useRef, useState } from 'react'
import { useAnchoredPopover } from './useAnchoredPopover'

export type RecordAction = 'open' | 'side' | 'tab' | 'copy' | 'duplicate' | 'trash' | 'select' | 'insert-after'
export function RecordActions({ name, run, allows, selected, point }: { name: string; run: (action: RecordAction) => void; allows?: (action: RecordAction) => boolean; selected?: boolean; point?: { x: number; y: number } }) {
  const id = useId()
  const [open, setOpen] = useState(!!point)
  const trigger = useRef<HTMLButtonElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  useAnchoredPopover(trigger, panel, 'end', true)
  useLayoutEffect(() => {
    const popup = panel.current
    if (!point || !popup) return
    popup.showPopover()
    const box = popup.getBoundingClientRect()
    const viewport = window.visualViewport
    const x = viewport?.offsetLeft ?? 0, y = viewport?.offsetTop ?? 0
    popup.style.left = Math.max(x + 8, Math.min(point.x, x + (viewport?.width ?? window.innerWidth) - box.width - 8)) + 'px'
    popup.style.top = Math.max(y + 8, Math.min(point.y, y + (viewport?.height ?? window.innerHeight) - box.height - 8)) + 'px'
  }, [point])
  const actions = [
    ['open', 'Открыть запись', ExternalLink], ['side', 'Открыть справа', PanelRight], ['tab', 'Открыть во вкладке', ExternalLink],
    ['insert-after', 'Вставить снизу', Plus],
    ['select', selected ? 'Снять выделение с записи' : 'Выделить запись', CheckSquare],
    ['copy', 'Копировать ссылку', Link2], ['duplicate', 'Создать копию', Copy], ['trash', 'В корзину', Trash2],
  ] as const
  return <>
    {!point && <button ref={trigger} type="button" className="icon-button record-actions-trigger" popoverTarget={id}
      draggable={false} onClick={() => { if (!panel.current?.matches(':popover-open')) setOpen(true) }} aria-label={'Действия записи «' + name + '»'} title="Действия записи">
      <Ellipsis size={15}/>
    </button>}
    <div id={id} ref={panel} popover="auto" className="popup record-actions-panel" role="dialog" aria-label="Действия записи"
      onToggle={event => { if (!event.currentTarget.matches(':popover-open')) setOpen(false) }}>
      {open && actions.filter(([action]) => allows?.(action) !== false).map(([action, label, Icon]) => <button key={action} type="button"
        className={'view-menu-item' + (action === 'trash' ? ' danger-text' : '')} onClick={() => {
          panel.current?.hidePopover()
          run(action)
        }}><Icon size={15}/><span>{label}</span></button>)}
    </div>
  </>
}
