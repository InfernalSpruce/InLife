import { useEffect, type RefObject } from 'react'

export function useAnchoredPopover(
  triggerRef: RefObject<HTMLButtonElement | null>,
  panelRef: RefObject<HTMLDivElement | null>,
  align: 'start' | 'end' | 'side' = 'start',
  flip = align !== 'end',
) {
  useEffect(() => {
    const trigger = triggerRef.current
    const panel = panelRef.current
    if (!trigger || !panel) return
    return bindAnchoredPopover(trigger, panel, align, flip)
  }, [triggerRef, panelRef, align, flip])
}

export function bindAnchoredPopover(trigger: HTMLButtonElement, panel: HTMLDivElement,
  align: 'start' | 'end' | 'side' = 'start', flip = align !== 'end',
) {
  const anchorElement = trigger
  const popup = panel
  const viewport = window.visualViewport
  const margin = 8
  const gap = 6
  let observer: ResizeObserver | undefined

  function start() {
    if (observer || !popup.matches(':popover-open')) return
    position()
    observer = new ResizeObserver(() => position())
    observer.observe(popup)
    observer.observe(anchorElement)
    window.addEventListener('scroll', position, true)
    window.addEventListener('resize', position)
    viewport?.addEventListener('resize', position)
    viewport?.addEventListener('scroll', position)
  }
  function stop() {
    observer?.disconnect()
    observer = undefined
    window.removeEventListener('scroll', position, true)
    window.removeEventListener('resize', position)
    viewport?.removeEventListener('resize', position)
    viewport?.removeEventListener('scroll', position)
  }
  function position(event?: Event) {
    if (event?.target instanceof Node && popup.contains(event.target)) return
    const x = viewport?.offsetLeft ?? 0
    const y = viewport?.offsetTop ?? 0
    const width = viewport?.width ?? window.innerWidth
    const height = viewport?.height ?? window.innerHeight
    popup.style.setProperty('--popover-height', height + 'px')
    const anchor = anchorElement.getBoundingClientRect()
    const below = anchor.bottom + gap
    const tail = y + height - margin
    popup.style.setProperty('--popover-available-height', Math.max(0, tail - below, anchor.top - gap - y - margin) + 'px')
    const box = popup.getBoundingClientRect()
    const above = anchor.top - gap - box.height
    const preferredTop = !flip || below + box.height <= tail || above < y + margin ? below : above
    const side = align === 'side'
    const rightFits = anchor.right + gap + box.width <= x + width - margin
    const leftFits = anchor.left - gap - box.width >= x + margin
    const beside = side && (rightFits || leftFits)
    const left = beside ? (rightFits ? anchor.right + gap : anchor.left - gap - box.width)
      : align === 'end' ? anchor.right - box.width : anchor.left
    popup.style.left = Math.max(x + margin, Math.min(left, x + width - box.width - margin)) + 'px'
    popup.style.top = Math.max(y + margin, Math.min(beside ? anchor.top : preferredTop, tail - box.height)) + 'px'
  }
  function toggle() {
    if (popup.matches(':popover-open')) start()
    else stop()
  }
  popup.addEventListener('toggle', toggle)
  return () => { popup.removeEventListener('toggle', toggle); stop() }
}
