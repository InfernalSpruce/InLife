import { Check, ChevronDown } from 'lucide-react'
import { Children, Fragment, isValidElement, useId, useRef, type ReactNode } from 'react'
import { useAnchoredPopover } from './useAnchoredPopover'

export function SettingsSelect({ value, onChange, children, label, icons, display, 'aria-label': ariaLabel }: {
  value: string | number; onChange: (event: { target: { value: string } }) => void; children: ReactNode; label?: string; display?: ReactNode; icons?: Record<string, ReactNode>; 'aria-label'?: string
}) {
  const trigger = useRef<HTMLButtonElement>(null)
  const popup = useRef<HTMLDivElement>(null)
  const id = useId()
  useAnchoredPopover(trigger, popup, 'end', true)
  type Choice = { value: string | number; children: ReactNode; disabled?: boolean }
  function options(nodes: ReactNode): Choice[] {
    return Children.toArray(nodes).flatMap(child => {
      if (!isValidElement<{ value?: string | number; children: ReactNode; disabled?: boolean }>(child)) return []
      if (child.type === Fragment) return options(child.props.children)
      if (child.type !== 'option') return []
      return [{ ...child.props, value: child.props.value ?? String(child.props.children) }]
    })
  }
  const choices = options(children)
  const name = label ?? ariaLabel
  const selected = choices.find(option => String(option.value) === String(value))

  return <>
    <button ref={trigger} type="button" className="settings-select" popoverTarget={id}
      aria-label={name} aria-haspopup="listbox" onKeyDown={event => {
        if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
        event.preventDefault()
        if (!popup.current?.matches(':popover-open')) popup.current?.showPopover({ source: event.currentTarget })
        const selectedOption = popup.current?.querySelector<HTMLButtonElement>('[aria-selected=true]:not(:disabled)') ?? popup.current?.querySelector<HTMLButtonElement>('button:not(:disabled)')
        selectedOption?.focus()
      }}>{selected && icons?.[selected.value]}<span>{display ?? selected?.children ?? 'Выбрать'}</span><ChevronDown size={14} /></button>
    <div id={id} ref={popup} className="popup settings-select-options" popover="auto" role="listbox" aria-label={name}
      onKeyDown={event => {
        const keys = ['ArrowDown', 'ArrowUp', 'Home', 'End']
        if (!keys.includes(event.key)) return
        event.preventDefault()
        const options = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')]
        const index = options.indexOf(document.activeElement as HTMLButtonElement)
        const next = event.key === 'Home' ? 0 : event.key === 'End' ? options.length - 1
          : (index + (event.key === 'ArrowDown' ? 1 : -1) + options.length) % options.length
        options[next]?.focus()
      }}>
      {choices.map(option => <button key={option.value} type="button" role="option" disabled={option.disabled}
        aria-selected={option === selected} onClick={() => {
          popup.current?.hidePopover()
          trigger.current?.focus({ preventScroll: true })
          onChange({ target: { value: String(option.value) } })
        }}>{icons?.[option.value]}<span>{option.children}</span>{option === selected && <Check size={15} />}</button>)}
    </div>
  </>
}
