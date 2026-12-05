import { CheckSquare, Copy, Ellipsis, ExternalLink, Link2, PanelRight, Plus, Trash2 } from 'lucide-react'
import { useId, useRef, useState } from 'react'
import { useAnchoredPopover } from './useAnchoredPopover'

export type RecordAction = 'open' | 'side' | 'tab' | 'copy' | 'duplicate' | 'trash' | 'select' | 'insert-after'
export function RecordActions({ name, run, allows, selected }: { name: string; run: (action: RecordAction) => void; allows?: (action: RecordAction) => boolean; selected?: boolean }) {
  const id = useId()
  const [open, setOpen] = useState(false)
  const trigger = useRef<HTMLButtonElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  useAnchoredPopover(trigger, panel, 'end', true)
  const actions = [
    ['open', 'Открыть запись', ExternalLink], ['side', 'Открыть справа', PanelRight], ['tab', 'Открыть во вкладке', ExternalLink],
    ['insert-after', 'Вставить снизу', Plus],
    ['select', selected ? 'Снять выделение с записи' : 'Выделить запись', CheckSquare],
    ['copy', 'Копировать ссылку', Link2], ['duplicate', 'Создать копию', Copy], ['trash', 'В корзину', Trash2],
  ] as const
  return <>
    <button ref={trigger} type="button" className="icon-button record-actions-trigger" popoverTarget={id}
      draggable={false} onClick={() => { if (!panel.current?.matches(':popover-open')) setOpen(true) }} aria-label={'Действия записи «' + name + '»'} title="Действия записи">
      <Ellipsis size={15}/>
    </button>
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
