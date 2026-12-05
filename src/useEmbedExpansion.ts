import { useEffect, useRef, useState } from 'react'

export function useEmbedExpansion() {
  const surface = useRef<HTMLElement>(null)
  const [expanded, setExpanded] = useState(false)
  function toggle() { setExpanded(value => !value) }
  useEffect(() => {
    if (!expanded) return
    const node = surface.current
    const previous = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    function key(event: KeyboardEvent) {
      if (event.key === 'Escape' && !document.querySelector('dialog[open],:popover-open')) {
        event.preventDefault()
        setExpanded(false)
      }
    }
    const before = document.activeElement
    node?.querySelector<HTMLButtonElement>('[data-embed-expand]')?.focus({ preventScroll: true })
    document.addEventListener('keydown', key)
    return () => {
      document.body.style.overflow = previous
      document.removeEventListener('keydown', key)
      if (node?.isConnected && before instanceof HTMLElement && node.contains(before)) before.focus({ preventScroll: true })
    }
  }, [expanded])
  return { expanded, surface, toggle }
}
