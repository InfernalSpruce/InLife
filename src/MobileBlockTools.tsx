import { useEffect, useRef, useState, useSyncExternalStore, type PointerEvent as ReactPointerEvent } from 'react'
import { createPortal } from 'react-dom'
import { Check, Ellipsis, GripVertical } from 'lucide-react'
import { rootBlocks, type NoteEditor } from './useBlockRange'

const mobileQuery = '(max-width: 680px)'
function readMobile() { return matchMedia(mobileQuery).matches }
function subscribeMobile(notify: () => void) {
  const media = matchMedia(mobileQuery)
  media.addEventListener('change', notify)
  return () => media.removeEventListener('change', notify)
}
export function useMobileLayout() {
  return useSyncExternalStore(subscribeMobile, readMobile, () => false)
}

type Row = { id: string; top: number; left: number; link: boolean }
type ElementRow = { id: string; element: HTMLElement; body: HTMLElement }
type Target = { id: string; where: 'before' | 'after'; top: number; left: number; width: number }
type Hold = { pointer: number; x: number; y: number; timer: number; active: boolean; yNow: number; readyIds: string[] }

const calloutRow = '.bn-block[data-id]:has(> .node-listvaCallout)'
const columnRow = '.bn-block[data-id]:has(> .node-listvaColumns)'

function visibleRows(root: HTMLElement): ElementRow[] {
  return Array.from(root.querySelectorAll<HTMLElement>('.bn-block[data-id]')).flatMap(element => {
    const body = element.firstElementChild
    if (!(body instanceof HTMLElement) || body.matches('.node-listvaColumn,.node-listvaColumns') ||
      element.parentElement?.closest(calloutRow)) return []
    const header = body.querySelector<HTMLElement>(':scope > .bn-toggle-slot > .bn-block-content')
    const database = body.matches('.node-listvaDatabase') ? body.querySelector<HTMLElement>('.embedded-database') : null
    const visibleBody = body.matches('.node-listvaCallout') ? element : database ?? header ?? body
    if (!visibleBody.getBoundingClientRect().height) return []
    return [{ id: element.dataset.id!, element, body: visibleBody }]
  })
}

export function MobileBlockTools({ editor, owner, ids, choose, reportError }: {
  editor: NoteEditor; owner: string; ids: string[]
  choose: (id: string, anchor: HTMLElement) => void; reportError: (message: string) => void
}) {
  const [layer, setLayer] = useState<HTMLDivElement | null>(null)
  const [rows, setRows] = useState<Row[]>([])
  const [focused, setFocused] = useState<string>()
  const [drop, setDrop] = useState<Target>()
  const selected = useRef(ids)
  selected.current = ids
  const onError = useRef(reportError)
  onError.current = reportError
  const [root, setRoot] = useState<HTMLElement | null>(null)
  useEffect(() => { setRoot(editor.domElement ?? null) }, [editor])
  const surface = root?.closest<HTMLElement>('.notes-editor')

  useEffect(() => {
    if (!root || !surface || !layer) return
    const controller = new AbortController()
    const capture = { signal: controller.signal, capture: true }
    let measureFrame = 0
    let scrollFrame = 0
    let hold: Hold | undefined
    let target: Target | undefined
    let suppressClickUntil = 0
    const page = root.closest<HTMLElement>('.main-shell > .content, .workspace-page-scroll > .content')
    const wideDatabases = new Map<HTMLElement, string>()

    function measureDatabases() {
      if (!page) return
      const { left, width } = page.getBoundingClientRect()
      const safeArea = parseFloat(getComputedStyle(page).getPropertyValue('--mobile-db-gutter')) || 8
      const active = new Set<HTMLElement>()
      for (const database of root!.querySelectorAll<HTMLElement>('.node-listvaDatabase .embedded-database')) {
        const container = database.parentElement!
        if (container.closest(calloutRow + ',' + columnRow) || !container.getBoundingClientRect().width) continue
        active.add(database)
        const offset = left + safeArea - container.getBoundingClientRect().left
        const signature = Math.round(offset) + '/' + Math.floor(width - 2 * safeArea)
        if (wideDatabases.get(database) === signature) continue
        database.style.setProperty('--mobile-db-start', Math.round(offset) + 'px')
        database.style.setProperty('--mobile-db-width', Math.floor(width - 2 * safeArea) + 'px')
        wideDatabases.set(database, signature)
      }
      for (const database of wideDatabases.keys()) {
        if (active.has(database)) continue
        clearDatabaseLayout(database)
        wideDatabases.delete(database)
      }
    }

    function clearDatabaseLayout(database: HTMLElement) {
      database.style.removeProperty('--mobile-db-start')
      database.style.removeProperty('--mobile-db-width')
    }

    function measure() {
      if (measureFrame) return
      measureFrame = requestAnimationFrame(() => {
        measureFrame = 0
        measureDatabases()
        const base = layer!.getBoundingClientRect()
        const next = visibleRows(root!).map(({ id, body }) => {
          const box = body.getBoundingClientRect()
          return { id, top: box.top - base.top + Math.min(box.height / 2, 20),
            left: Math.min(box.right, document.documentElement.clientWidth - 32) - base.left,
            link: body.matches('.node-listvaSubpage') }
        })
        setRows(current => current.length === next.length && current.every((row, i) =>
          row.id === next[i].id && row.top === next[i].top && row.left === next[i].left && row.link === next[i].link)
          ? current : next)
      })
    }
    const resize = new ResizeObserver(measure)
    resize.observe(root)
    const changes = new MutationObserver(measure)
    changes.observe(root, { subtree: true, childList: true, attributes: true, attributeFilter: ['class', 'data-show-children', 'open', 'style'] })
    window.addEventListener('resize', measure, { signal: controller.signal })
    measure()

    function rowAt(event: Event) {
      if (!(event.target instanceof Element)) return null
      let row = event.target.closest<HTMLElement>('.bn-block[data-id]')
      let container = row?.parentElement?.closest<HTMLElement>(calloutRow)
      while (container) {
        row = container
        container = row.parentElement?.closest<HTMLElement>(calloutRow)
      }
      return row
    }
    function selectedRow(row: HTMLElement | null) {
      while (row && root!.contains(row)) {
        if (selected.current.includes(row.dataset.id!)) return row
        row = row.parentElement?.closest<HTMLElement>('.bn-block[data-id]') ?? null
      }
      return null
    }
    function findTarget(y: number, x: number) {
      const base = layer!.getBoundingClientRect()
      let nearest = Infinity
      target = undefined
      for (const { id, element, body } of visibleRows(root!)) {
        if (selectedRow(element) || (hold?.readyIds ?? []).some(id => element.closest('.bn-block[data-id="' + CSS.escape(id) + '"]'))) continue
        const box = body.getBoundingClientRect()
        const distance = Math.max(box.top - y, y - box.bottom, 0) + Math.max(box.left - x, x - box.right, 0) * .3
        if (distance >= nearest) continue
        nearest = distance
        const where = y < (box.top + box.bottom) / 2 ? 'before' : 'after'
        target = { id, where, top: (where === 'before' ? box.top : box.bottom) - base.top,
          left: box.left - base.left, width: box.width }
      }
      setDrop(target)
    }
    function autoScroll() {
      if (!hold?.active) return
      const pane = root!.closest<HTMLElement>('.side-pane-scroll, .record-template-dialog, .record-preview-center, .app-shell[data-native-chrome] .workspace-page-scroll, .main-shell')
      const scroll = pane && pane.scrollHeight > pane.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(pane).overflowY)
        ? pane : document.scrollingElement
      const bounds = pane?.getBoundingClientRect()
      const upper = Math.max(0, bounds?.top ?? 0)
      const sheet = document.querySelector('.mobile-block-sheet:popover-open')?.getBoundingClientRect()
      const lower = Math.min(innerHeight, bounds?.bottom ?? innerHeight, sheet?.top ?? innerHeight)
      const amount = hold.yNow < upper + 65 ? -12 : hold.yNow > lower - 38 ? 12 : 0
      if (scroll && amount) {
        scroll.scrollTop += amount
        findTarget(hold.yNow, hold.x)
      }
      scrollFrame = requestAnimationFrame(autoScroll)
    }
    function resetHold() {
      if (hold) clearTimeout(hold.timer)
      hold = undefined
      target = undefined
      setDrop(undefined)
      cancelAnimationFrame(scrollFrame)
      surface!.classList.remove('mobile-moving-blocks')
    }
    surface.addEventListener('pointerdown', event => {
      const row = rowAt(event)
      const handle = event.target instanceof Element ? event.target.closest<HTMLElement>('.mobile-row-control') : null
      const id = handle?.dataset.blockId
      if (event.button !== 0 || (!selectedRow(row) && !id)) return
      const readyIds = id && !selected.current.includes(id) ? [id] : selected.current
      resetHold()
      event.preventDefault()
      if (!id) { event.stopPropagation(); root.setPointerCapture(event.pointerId) }
      else handle?.setPointerCapture(event.pointerId)
      hold = { pointer: event.pointerId, x: event.clientX, y: event.clientY, yNow: event.clientY, readyIds,
        active: false, timer: window.setTimeout(() => {
          if (!hold) return
          hold.active = true
          window.getSelection()?.removeAllRanges()
          surface.classList.add('mobile-moving-blocks')
          autoScroll()
        }, 380) }
    }, capture)
    surface.addEventListener('pointermove', event => {
      if (!hold || hold.pointer !== event.pointerId) return
      if (!hold.active) {
        if (Math.hypot(event.clientX - hold.x, event.clientY - hold.y) > 10) resetHold()
        return
      }
      event.preventDefault()
      hold.x = event.clientX
      hold.yNow = event.clientY
      findTarget(event.clientY, event.clientX)
    }, capture)
    surface.addEventListener('pointerup', event => {
      if (!hold || hold.pointer !== event.pointerId) return
      const destination = hold.active ? target : undefined
      const ids = hold.readyIds
      if (hold.active) suppressClickUntil = performance.now() + 400
      resetHold()
      if (!destination) return
      const ordered = visibleRows(root).map(row => row.id).filter(id => ids.includes(id))
      const blocks = rootBlocks(editor, ordered)
      const anchor = editor.getBlock(destination.id)
      if (!blocks.length || !anchor) return
      try {
        editor.transact(() => {
          editor.removeBlocks(blocks)
          editor.insertBlocks(blocks, anchor, destination.where)
        })
        // Recreated editor nodes need their selection paint restored.
        for (const row of visibleRows(root)) if (selected.current.includes(row.id)) row.element.classList.add('whole-block-selected')
      } catch {
        onError.current('Не удалось переместить блоки.')
      }
    }, capture)
    surface.addEventListener('pointercancel', resetHold, capture)
    surface.addEventListener('lostpointercapture', resetHold, capture)
    root.addEventListener('contextmenu', event => {
      if (selectedRow(rowAt(event))) event.preventDefault()
    }, capture)
    surface.addEventListener('click', event => {
      const row = rowAt(event)
      if (selectedRow(row) || performance.now() < suppressClickUntil) {
        event.preventDefault()
        event.stopPropagation()
        return
      }
      const id = row?.dataset.id
      if (id && visibleRows(root).some(item => item.id === id)) setFocused(id)
    }, capture)
    return () => {
      controller.abort()
      resize.disconnect()
      changes.disconnect()
      cancelAnimationFrame(measureFrame)
      cancelAnimationFrame(scrollFrame)
      if (hold) clearTimeout(hold.timer)
      surface.classList.remove('mobile-moving-blocks')
      for (const database of wideDatabases.keys()) clearDatabaseLayout(database)
    }
  }, [editor, root, surface, layer])

  return surface && createPortal(<div ref={setLayer} className="mobile-block-controls" data-export-control data-block-owner={owner}>
    {rows.filter(row => ids.length || row.link || row.id === focused).map(row => {
      const checked = ids.includes(row.id)
      return <button key={row.id} type="button" className="mobile-row-control" data-block-id={row.id}
        style={{ top: row.top, left: row.left }}
        aria-label={ids.length ? (checked ? 'Снять выделение блока' : 'Выделить блок') : 'Действия блока'}
        aria-pressed={ids.length ? checked : undefined}
        onPointerDown={event => event.preventDefault()}
        onClick={event => choose(row.id, event.currentTarget)}>
        {ids.length ? <span className="mobile-block-dot">{checked && <Check size={12}/>}</span>
          : row.link ? <Ellipsis size={18}/> : <GripVertical size={18}/>}
      </button>
    })}
    {drop && <i className="mobile-block-drop" style={{ top: drop.top, left: drop.left, width: drop.width }}/>}
  </div>, surface)
}

export function MobileSheetGrip({ height, resize, dismiss }: {
  height: number; resize: (height: number) => void; dismiss: () => void
}) {
  const gesture = useRef<{ pointer: number; y: number; height: number; next: number;
    samples: { y: number; time: number }[] }>(undefined)
  function stop(event: ReactPointerEvent<HTMLButtonElement>, cancelled = false) {
    const current = gesture.current
    if (current?.pointer !== event.pointerId) return
    gesture.current = undefined
    const recent = current.samples.find(sample => event.timeStamp - sample.time <= 100)
    const fastDown = !!recent && event.clientY - current.y >= 36 &&
      (event.clientY - recent.y) / Math.max(12, event.timeStamp - recent.time) > 1.15
    if (cancelled) resize(current.height)
    else if (current.next < 105 || fastDown) dismiss()
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId)
  }
  return <button type="button" className="mobile-sheet-grip" aria-label="Высота меню блока"
    onPointerDown={event => {
      if (event.button !== 0 || gesture.current) return
      event.preventDefault()
      event.currentTarget.setPointerCapture(event.pointerId)
      gesture.current = { pointer: event.pointerId, y: event.clientY, height, next: height,
        samples: [{ y: event.clientY, time: event.timeStamp }] }
    }}
    onPointerMove={event => {
      const current = gesture.current
      if (current?.pointer !== event.pointerId) return
      current.samples = current.samples.filter(sample => event.timeStamp - sample.time <= 100)
      current.samples.push({ y: event.clientY, time: event.timeStamp })
      current.next = Math.max(64, Math.min(innerHeight * .9, current.height + current.y - event.clientY))
      resize(current.next)
    }}
    onPointerUp={event => stop(event)}
    onPointerCancel={event => stop(event, true)}
    onLostPointerCapture={event => stop(event, true)}
    onKeyDown={event => {
      if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return
      event.preventDefault()
      const next = Math.min(innerHeight * .9, height + (event.key === 'ArrowUp' ? 64 : -64))
      if (next < 105) dismiss()
      else resize(next)
    }}><span/></button>
}

export function MobileSidebarEdge({ close }: { close: () => void }) {
  const swipe = useRef<{ pointer: number; x: number; y: number; sidebar: HTMLElement }>(undefined)

  function finish(event: ReactPointerEvent<HTMLDivElement>, cancelled = false) {
    const current = swipe.current
    if (current?.pointer !== event.pointerId) return
    swipe.current = undefined
    const distance = current.x - event.clientX
    const shouldClose = !cancelled && distance >= 50 && distance > Math.abs(event.clientY - current.y)
    current.sidebar.style.removeProperty('--sidebar-swipe')
    if (shouldClose) close()
  }
  return <div className="mobile-sidebar-edge" aria-hidden="true"
    onPointerDown={event => {
      const sidebar = event.currentTarget.closest('aside')
      if (!sidebar || event.button !== 0 || swipe.current) return
      swipe.current = { pointer: event.pointerId, x: event.clientX, y: event.clientY, sidebar }
      event.currentTarget.setPointerCapture(event.pointerId)
    }}
    onPointerMove={event => {
      const current = swipe.current
      if (current?.pointer !== event.pointerId) return
      const distance = current.x - event.clientX
      if (distance > Math.abs(event.clientY - current.y))
        current.sidebar.style.setProperty('--sidebar-swipe', -distance + 'px')
      else current.sidebar.style.removeProperty('--sidebar-swipe')
    }}
    onPointerUp={event => finish(event)}
    onPointerCancel={event => finish(event, true)}
    onLostPointerCapture={event => finish(event, true)}
  />
}
