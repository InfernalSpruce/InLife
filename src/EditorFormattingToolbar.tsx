import { ComponentsContext, FormattingToolbar, useComponentsContext, useUIMode, type ComponentProps } from '@blocknote/react'
import { Check, ChevronDown } from 'lucide-react'
import { createPortal } from 'react-dom'
import { useId, useRef, useState } from 'react'
import { useAnchoredPopover } from './useAnchoredPopover'

function KeyboardBlockTypeSelect({ items, isDisabled, portalElement }: ComponentProps['FormattingToolbar']['Select']) {
  const id = useId()
  const trigger = useRef<HTMLButtonElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  const [open, setOpen] = useState(false)
  useAnchoredPopover(trigger, panel)
  const current = items.find(item => item.isSelected)
  if (!current) return null

  return <>
    <button ref={trigger} type="button" className="mobile-block-type-trigger"
      disabled={isDisabled} aria-haspopup="listbox" aria-controls={id} aria-expanded={open}
      style={{ display: 'flex', flexShrink: 0, alignItems: 'center', gap: 5, padding: '4px 8px', border: 0,
        borderRadius: 5, background: 'transparent', color: 'inherit', font: 'inherit', whiteSpace: 'nowrap' }}
      onPointerDown={event => event.preventDefault()} onMouseDown={event => event.preventDefault()}
      onClick={() => {
        if (panel.current?.matches(':popover-open')) panel.current.hidePopover()
        else panel.current?.showPopover({ source: trigger.current! })
      }}>
      {current.icon}{current.text}<ChevronDown size={14}/>
    </button>
    {portalElement && createPortal(<div ref={panel} id={id} popover="auto"
      className="popup settings-select-options mobile-block-type-options" role="listbox"
      aria-label="Тип блока"
      onToggle={event => setOpen(event.currentTarget.matches(':popover-open'))}
      style={{ maxHeight: 'min(320px, calc(var(--popover-height, 100dvh) - 16px))' }}>
      {items.map(item => <button key={item.text} type="button" role="option" aria-selected={item.isSelected}
        disabled={item.isDisabled} style={{ minHeight: 40 }}
        onPointerDown={event => event.preventDefault()} onMouseDown={event => event.preventDefault()}
        onClick={() => {
          panel.current?.hidePopover()
          item.onClick()
        }}>
        {item.icon}<span>{item.text}</span>{item.isSelected && <Check size={14}/>}
      </button>)}
    </div>, portalElement)}
  </>
}

export function EditorFormattingToolbar() {
  const components = useComponentsContext()!
  const mode = useUIMode()
  if (mode !== 'mobile') return <FormattingToolbar/>
  // Mantine's menu can move focus away from the editor on a virtual keyboard.
  // Keep the normal toolbar items, replacing just the mobile type dropdown.
  return <ComponentsContext.Provider value={{ ...components, FormattingToolbar: {
    ...components.FormattingToolbar, Select: KeyboardBlockTypeSelect,
  } }}><FormattingToolbar/></ComponentsContext.Provider>
}
