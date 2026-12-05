import { useEffect, useRef, useState, type PointerEvent } from 'react'

type Point = { x: number; y: number }
type Selection = { left: number; top: number; width: number; height: number }
type Drag = { origin: Point; id: number; started: boolean; hadSelection: boolean; initial: Set<string> }

export function useRecordSelection(picked: Set<string>, update: (ids: Set<string>) => void) {
  const section = useRef<HTMLElement>(null)
  const drag = useRef<Drag | null>(null)
  const suppress = useRef(false)
  const [box, setBox] = useState<Selection>()

  useEffect(() => {
    section.current?.querySelectorAll<HTMLElement>('[data-export-record]').forEach(row =>
      row.toggleAttribute('data-range-selected', picked.has(row.dataset.exportRecord!)))
  })
  useEffect(() => {
    if (!picked.size) return
    const clearOutside = (event: globalThis.PointerEvent) => {
      if (event.button !== 0 || !(event.target instanceof Node)) return
      if (!section.current?.contains(event.target)) update(new Set())
    }
    const clearOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !document.querySelector('dialog[open], :popover-open')) update(new Set())
    }
    document.addEventListener('pointerdown', clearOutside, true)
    document.addEventListener('keydown', clearOnEscape)
    return () => {
      document.removeEventListener('pointerdown', clearOutside, true)
      document.removeEventListener('keydown', clearOnEscape)
    }
  }, [picked.size, update])

  function down(event: PointerEvent<HTMLElement>) {
    if (event.button !== 0 || event.pointerType === 'touch' || !(event.target instanceof Element)) return
    if (!event.currentTarget.contains(event.target)) return
    if (event.target.closest('input,textarea,select,dialog,[popover],.database-toolbar,.database-top,.record-selection-bar,.database-row-tools,.resize-grip,thead')) return
    if (event.target.closest('[draggable=true]') && !event.shiftKey) return
    const handle = event.target.closest('button,a,summary,[draggable=true]')
    if (handle && !event.target.closest('.row-link,.record-link,.view-record-title,.board-card')) return
    drag.current = { origin: { x: event.clientX, y: event.clientY }, id: event.pointerId, started: false, hadSelection: !!picked.size,
      initial: event.ctrlKey || event.metaKey ? picked : new Set() }
    suppress.current = false
    event.preventDefault()
  }
  function move(event: PointerEvent<HTMLElement>) {
    const active = drag.current
    if (!active || active.id !== event.pointerId || !section.current || !(event.buttons & 1)) return
    if (!active.started) {
      if (Math.hypot(active.origin.x - event.clientX, active.origin.y - event.clientY) < 6) return
      active.started = true
      suppress.current = true
      section.current.setPointerCapture(event.pointerId)
      window.getSelection()?.removeAllRanges()
    }
    const left = Math.min(active.origin.x, event.clientX), top = Math.min(active.origin.y, event.clientY)
    const right = Math.max(active.origin.x, event.clientX), bottom = Math.max(active.origin.y, event.clientY)
    const next = new Set(active.initial)
    section.current.querySelectorAll<HTMLElement>('[data-export-record]').forEach(record => {
      const area = record.getBoundingClientRect()
      if (area.width > 0 && area.height > 0 && area.right > left && area.left < right && area.bottom > top && area.top < bottom) {
        next.add(record.dataset.exportRecord!)
      }
    })
    update(next)
    event.preventDefault()
    const base = section.current.getBoundingClientRect()
    setBox({ left: left - base.left, top: top - base.top, width: right - left, height: bottom - top })
  }
  function clearOnClick(target: EventTarget | null, preserve: boolean) {
    if (!picked.size || preserve || !(target instanceof Element)) return
    if (!target.closest('input[type=checkbox],.record-selection-bar,.database-row-tools,.record-actions-trigger,dialog,[popover]')) update(new Set())
  }
  function finish() {
    drag.current = null
    setBox(undefined)
    if (suppress.current) window.setTimeout(() => { suppress.current = false }, 0)
  }
  return { section, box, down, move, finish, clearOnClick, suppress, hadSelection: drag.current?.hadSelection ?? false }
}
