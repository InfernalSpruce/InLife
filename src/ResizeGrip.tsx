import { useRef } from 'react'

export function ResizeGrip({ label, size, min, max, onResize, onCommit, onReset, resetHint, className, reverse = false, axis = 'x' }: {
  label: string
  size: number
  min: number
  max: number
  onResize: (width: number) => void
  onCommit: (width: number) => void
  onReset?: (grip: HTMLDivElement) => void
  resetHint?: string
  className?: string
  reverse?: boolean
  axis?: 'x' | 'y'
}) {
  const drag = useRef<{ start: number; width: number; current: number; moved: boolean } | null>(null)
  const bound = (value: number) => Math.round(Math.max(min, Math.min(max, value)))
  return <div role="separator" aria-label={label} aria-orientation={axis === 'x' ? 'vertical' : 'horizontal'} aria-valuemin={min}
    aria-valuemax={max} aria-valuenow={bound(size)} tabIndex={0} className={'resize-grip ' + (className ?? '')}
    onPointerDown={event => {
      if (event.button !== 0) return
      event.preventDefault()
      event.currentTarget.focus()
      event.currentTarget.setPointerCapture(event.pointerId)
      drag.current = { start: axis === 'x' ? event.clientX : event.clientY, width: size, current: size, moved: false }
    }}
    onPointerMove={event => {
      if (!drag.current) return
      const offset = (axis === 'x' ? event.clientX : event.clientY) - drag.current.start
      if (!drag.current.moved && Math.abs(offset) < 1) return
      drag.current.moved = true
      drag.current.current = bound(drag.current.width + offset * (reverse ? -1 : 1))
      onResize(drag.current.current)
    }}
    onLostPointerCapture={() => {
      const current = drag.current
      drag.current = null
      if (current?.moved) onCommit(current.current)
    }}
    title={onReset ? resetHint ?? 'Двойной щелчок — выровнять соседние колонки' : undefined}
    onDoubleClick={onReset ? event => { event.preventDefault(); onReset(event.currentTarget) } : undefined}
    onKeyDown={event => {
      if (onReset && event.key === 'Enter') {
        event.preventDefault()
        onReset(event.currentTarget)
        return
      }
      const delta = (event.shiftKey ? 40 : 10) * (reverse ? -1 : 1)
      const smaller = axis === 'x' ? 'ArrowLeft' : 'ArrowUp'
      const larger = axis === 'x' ? 'ArrowRight' : 'ArrowDown'
      const next = { [smaller]: size - delta, [larger]: size + delta, Home: min, End: max }[event.key]
      if (next === undefined) return
      event.preventDefault()
      onCommit(bound(next))
    }} />
}
