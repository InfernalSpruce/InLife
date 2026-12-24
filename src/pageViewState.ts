import { useLayoutEffect, useRef, useState, type RefObject } from 'react'

type ScrollPosition = { top: number; left: number }
const memory = new Map<string, string>()
function readPreference(key: string) {
  try { return memory.get(key) ?? localStorage.getItem(key) ?? undefined } catch { return memory.get(key) }
}
function writePreference(key: string, value: string) {
  memory.delete(key)
  memory.set(key, value)
  if (memory.size > 500) memory.delete(memory.keys().next().value!)
  try { localStorage.setItem(key, value); memory.delete(key) } catch { /* Restore within this session even if storage is unavailable. */ }
}
function preferenceKey(kind: string, ...parts: string[]) {
  return 'inlife:view:' + JSON.stringify([kind, ...parts])
}
export function pageViewScope(scope: string, pageId: string) {
  return preferenceKey('scroll', scope, pageId)
}
export function readPagePreference(scope: string, name: string) {
  return readPreference(preferenceKey('choice', scope, name))
}
export function rememberPagePreference(scope: string, name: string, value: string) {
  writePreference(preferenceKey('choice', scope, name), value)
}
export function usePageViews(scope: string) {
  const [, refresh] = useState(0)
  return {
    active: (placement: string) => readPagePreference(scope, placement),
    select: (placement: string, viewId: string) => {
      rememberPagePreference(scope, placement, viewId)
      refresh(current => current + 1)
    },
  }
}

function readPosition(key: string): ScrollPosition {
  try {
    const value = JSON.parse(readPreference(key) ?? 'null')
    if (Number.isFinite(value?.top) && Number.isFinite(value?.left))
      return { top: Math.max(0, value.top), left: Math.max(0, value.left) }
  } catch { }
  return { top: 0, left: 0 }
}

// Scroll is UI state only; it is deliberately not part of the synced document or its history.
export function usePageScroll(key: string | undefined, root: RefObject<HTMLElement | null>,
  container = false, skipRestore = false, verticalOnly = false) {
  const save = useRef<() => void>(() => {})
  const skip = useRef(skipRestore)
  skip.current = skipRestore
  useLayoutEffect(() => {
    const element = root.current
    if (!key || !element) return
    const target = container ? element : window
    const previousRestoration = history.scrollRestoration
    if (!container) history.scrollRestoration = 'manual'
    const position = () => container
      ? { top: element.scrollTop, left: verticalOnly ? 0 : element.scrollLeft }
      : { top: window.scrollY, left: window.scrollX }
    const desired = readPosition(key)
    if (verticalOnly) desired.left = 0
    let latest = desired
    let restoring = !skip.current
    let timer = 0
    let frame = 0
    let timeout = 0
    let settleTimer = 0
    let observer: ResizeObserver | undefined
    const scroller = container ? element : document.documentElement
    const previousAnchor = scroller.style.overflowAnchor
    function flush() {
      clearTimeout(timer)
      timer = 0
      writePreference(key!, JSON.stringify(latest))
    }
    function onScroll() {
      if (restoring) return
      latest = position()
      clearTimeout(timer)
      timer = window.setTimeout(flush, 150)
    }
    function stopRestore() {
      restoring = false
      cancelAnimationFrame(frame)
      clearTimeout(timeout)
      clearTimeout(settleTimer)
      observer?.disconnect()
      scroller.style.overflowAnchor = previousAnchor
    }
    function saveCurrent() {
      if (!restoring) latest = position()
      flush()
    }
    save.current = saveCurrent
    function restore() {
      if (!restoring) return
      target.scrollTo({ ...desired, behavior: 'instant' })
      const actual = position()
      clearTimeout(settleTimer)
      if (Math.abs(actual.top - desired.top) <= 1 && Math.abs(actual.left - desired.left) <= 1) {
        latest = actual
        if (!desired.top && !desired.left) stopRestore()
        else settleTimer = window.setTimeout(stopRestore, 250)
      }
    }
    function interrupt() {
      if (restoring) {
        stopRestore()
        latest = position()
      }
    }
    target.addEventListener('scroll', onScroll, { passive: true })
    window.addEventListener('pagehide', saveCurrent)
    target.addEventListener('pointerdown', interrupt, { passive: true })
    target.addEventListener('wheel', interrupt, { passive: true })
    target.addEventListener('touchstart', interrupt, { passive: true })
    target.addEventListener('keydown', interrupt)
    if (restoring) {
      // The editor/media can finish laying out after navigation. Retry while the
      // requested position is still beyond the document, unless the reader acts.
      scroller.style.overflowAnchor = 'none'
      observer = new ResizeObserver(restore)
      observer.observe(element)
      for (const child of element.querySelectorAll<HTMLElement>(':scope > main, :scope > article, .notes-editor'))
        observer.observe(child)
      timeout = window.setTimeout(stopRestore, 3000)
      restore()
      if (restoring) frame = requestAnimationFrame(restore)
    }
    return () => {
      stopRestore()
      flush() // The previous page's last scroll event, not the new page's clamped offset.
      save.current = () => {}
      target.removeEventListener('scroll', onScroll)
      target.removeEventListener('pointerdown', interrupt)
      target.removeEventListener('wheel', interrupt)
      target.removeEventListener('touchstart', interrupt)
      target.removeEventListener('keydown', interrupt)
      window.removeEventListener('pagehide', saveCurrent)
      if (!container) history.scrollRestoration = previousRestoration
    }
  }, [key, root, container, verticalOnly])
  return () => save.current()
}
