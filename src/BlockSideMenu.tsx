import { codeBlockOptions } from '@blocknote/code-block'
import { blockColors as colors } from './blockColors'
import { PageLinkSettings } from './PageLinkCard'
import { SideMenuExtension } from '@blocknote/core/extensions'
import {
  AddBlockButton,
  SideMenu,
  SideMenuController,
  useBlockNoteEditor,
  useExtension,
  useExtensionState,
} from '@blocknote/react'
import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  ArrowDown,
  ArrowUp,
  Check,
  ChevronLeft,
  ChevronRight,
  ClipboardCopy,
  Columns2,
  Copy,
  CopyPlus,
  FileInput,
  FilePenLine,
  FolderInput,
  GripVertical,
  LayoutTemplate,
  Link,
  List,
  Lightbulb,
  MessageSquare,
  MessageSquareText,
  PaintBucket,
  Plus,
  Repeat2,
  Scale,
  Scissors,
  Trash2,
  Unlink2,
  type LucideIcon,
} from 'lucide-react'
import { createContext, useCallback, useContext, useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { editorSchema, PageBlocks, type NoteBlock } from './editorSchema'
import { BlockTypeIcon, blockTypeLabel } from './blockTypeIcons'
import { titleOf, type Page } from './model'
import { columnDestination, moveIntoColumn } from './columnDrop'
import { copyTree, rootBlocks, useBlockRange } from './useBlockRange'
import { MobileBlockTools, MobileSheetGrip, useMobileLayout } from './MobileBlockTools'

const choices = [
  ['paragraph', 'Текст', 'paragraph'],
  ['checkListItem', 'Список задач', 'check_list'],
  ['heading', 'Заголовок 1', 'heading', 1],
  ['heading', 'Заголовок 2', 'heading_2', 2],
  ['heading', 'Заголовок 3', 'heading_3', 3],
  ['heading', 'Заголовок 4', 'heading_4', 4],
  ['bulletListItem', 'Маркированный список', 'bullet_list'],
  ['numberedListItem', 'Нумерованный список', 'numbered_list'],
  ['toggleListItem', 'Раскрываемый список', 'toggle_list'],
  ['quote', 'Цитата', 'quote'],
  ['listvaCallout', 'Акцентный блок', 'callout'],
  ['codeBlock', 'Фрагмент кода', 'code_block'],
  ['listvaFormula', 'Формула LaTeX', 'formula'],
  ['listvaMindMap', 'Интеллект-карта', 'mindMap'],
  ['heading', 'Сворачиваемый заголовок 1', 'toggle_heading', 1, true],
  ['heading', 'Сворачиваемый заголовок 2', 'toggle_heading_2', 2, true],
  ['heading', 'Сворачиваемый заголовок 3', 'toggle_heading_3', 3, true],
  ['heading', 'Сворачиваемый заголовок 4', 'toggle_heading_4', 4, true],
] as const
const convertible = new Set<string>(choices.map(([type]) => type))

type Request = { ids: string[]; active: string; top: number; left: number; anchor: HTMLElement }
type Sub = 'convert' | 'color' | 'align' | 'link' | 'copyTo' | 'moveTo' | 'comment' | 'column'
const ControlsOwner = createContext('')
const mime = 'application/x-listva-blocks+json'
export type BlockActionsProps = {
  page: Page
  persistIds: () => void
  exportBlocks?: (blocks: NoteBlock[]) => void
  destinations?: Page[]
  toSubpage?: (title: string, blocks: NoteBlock[]) => string
  sendToPage?: (id: string, blocks: NoteBlock[], move: boolean) => void
  saveComment?: (blockId: string, text: string) => void
  onError: (message: string) => void
  editSource?: (id: string) => void
  openAiBlocks?: (ids: string[]) => void
  editMediaSize?: (id: string) => void
  onMobileSelection?: (selected: boolean) => void
  clearMobileSelection?: number
}

export function textOf(content: unknown): string {
  if (typeof content === 'string') return content
  if (Array.isArray(content)) return content.map(textOf).join('')
  if (content && typeof content === 'object') {
    if ('text' in content) return textOf(content.text)
    if ('content' in content) return textOf(content.content)
  }
  return ''
}

function rowElement(root: ParentNode, id: string) {
  return root.querySelector<HTMLElement>('.bn-block[data-id="' + CSS.escape(id) + '"]')
}

function gridColumn(row: Element | null) {
  const block = row?.closest<HTMLElement>('.bn-block:has(> .node-listvaColumn)')
  const wrapper = block?.parentElement
  const grid = wrapper?.parentElement
  if (!block || !wrapper || !grid || getComputedStyle(grid).gridAutoFlow !== 'column') return
  return { wrapper, grid, block }
}

function columnHoverRow(probe: HTMLElement | null, x: number, y: number) {
  const row = probe?.closest('.bn-block:has(> .node-listvaColumns)')
  const grid = row?.querySelector(':scope > .bn-block-group')
  if (!grid || getComputedStyle(grid).gridAutoFlow !== 'column') return
  const columns = [...grid.querySelectorAll<HTMLElement>(':scope > .bn-block-outer > .bn-block')]
  if (!columns.length) return
  const column = columns.find(item => x <= item.getBoundingClientRect().right + 8) ?? columns.at(-1)!
  if (probe && probe !== column && column.contains(probe)) return probe
  return [...column.querySelectorAll<HTMLElement>(':scope > .bn-block-group > .bn-block-outer > .bn-block')].find(block => {
    const bounds = block.getBoundingClientRect()
    return y >= bounds.top && y <= bounds.bottom
  })
}

function BlockTools() {
  const active = useExtensionState(SideMenuExtension, { selector: (state) => state?.block })
  const owner = useContext(ControlsOwner)
  const editor = useBlockNoteEditor(editorSchema)
  if (!active || active.type === 'listvaColumn' || active.type === 'listvaColumns') return null
  const root = editor.domElement
  const column = root && gridColumn(rowElement(root, active.id))
  const inset = Boolean(column?.wrapper.previousElementSibling)
  return (
    <SideMenu>
      <div
        className="block-tools"
        data-block-type={active.type}
        data-in-callout={!inset && editor.getParentBlock(active.id)?.type === 'listvaCallout' || undefined}
        data-column-inset={inset || undefined}
      >
        <AddBlockButton />
        <button
          className="bn-button block-grip"
          draggable
          type="button"
          aria-label="Действия блока"
          aria-haspopup="dialog"
          title="Перетащить или открыть меню блока"
          data-block-owner={owner}
          data-block-id={active.id}
        >
          <GripVertical size={18} aria-hidden="true" data-test="dragHandle" />
        </button>
      </div>
    </SideMenu>
  )
}

export function EditorBlockControls({
  page,
  destinations,
  sendToPage,
  toSubpage,
  saveComment,
  onError,
  persistIds,
  editSource,
  openAiBlocks,
  editMediaSize,
  exportBlocks,
  onMobileSelection,
  clearMobileSelection,
}: BlockActionsProps) {
  const { getPage } = useContext(PageBlocks)
  const editor = useBlockNoteEditor(editorSchema)
  const sideMenu = useExtension(SideMenuExtension)
  const owner = useId()
  const pageDropState = useRef({ pageId: page.id, destinations, sendToPage, onError })
  pageDropState.current = { pageId: page.id, destinations, sendToPage, onError }
  const mobile = useMobileLayout()
  const [mobileIds, setMobileIds] = useState<string[]>([])
  const [sheetHeight, setSheetHeight] = useState(0)
  const { selected, paint, selectBlock } = useBlockRange(editor, owner, mobile ? setMobileIds : undefined)
  const [request, setRequest] = useState<Request | null>(null)
  const [sub, setSub] = useState<Sub | null>(null)
  const [query, setQuery] = useState('')
  const [comment, setComment] = useState('')
  const [colorProp, setColorProp] = useState<'backgroundColor' | 'textColor'>('backgroundColor')
  const box = useRef<HTMLDivElement>(null)
  const list = useRef<HTMLDivElement>(null)
  const child = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement | null>(null)
  const close = useCallback(() => {
    setRequest(null)
    setSub(null)
    paint([])
  }, [paint])
  const open = useCallback(
    (next: Request) => {
      setRequest(next)
      setSub(null)
      paint(next.ids)
      setQuery('')
      setComment('')
    },
    [paint],
  )
  const hasSelection = mobile && mobileIds.length > 0
  const sheetOpen = mobile && !!request
  useEffect(() => {
    if (!sheetOpen) return
    const viewport = window.visualViewport
    const sheet = box.current
    if (!viewport || !sheet) return
    const position = () => {
      sheet.style.setProperty('--sheet-keyboard-offset', Math.max(0, innerHeight - viewport.offsetTop - viewport.height) + 'px')
      sheet.style.setProperty('--sheet-visible-height', viewport.height + 'px')
    }
    position()
    viewport.addEventListener('resize', position)
    viewport.addEventListener('scroll', position)
    return () => { viewport.removeEventListener('resize', position); viewport.removeEventListener('scroll', position) }
  }, [sheetOpen])
  useEffect(() => { onMobileSelection?.(hasSelection) }, [hasSelection, onMobileSelection])
  useEffect(() => () => onMobileSelection?.(false), [onMobileSelection])
  useEffect(() => { close() }, [clearMobileSelection, close, mobile])

  function selectMobile(id: string, anchor: HTMLElement) {
    if (!editor.getBlock(id)) return
    const ids = mobileIds.includes(id) ? mobileIds.filter(value => value !== id) : [...mobileIds, id]
    if (!ids.length) { close(); return }
    paint(ids)
    if (request) {
      setSub(null)
      setRequest({ ...request, ids, active: ids.includes(request.active) ? request.active : ids[0] })
    } else if (!mobileIds.length) {
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
      setSheetHeight(Math.round(innerHeight / 2))
      open({ active: id, ids, anchor, top: 0, left: 0 })
    }
  }

  function dismissSheet() {
    setSub(null)
    setRequest(null)
  }

  useEffect(() => {
    const listeners = new AbortController()
    const options = { capture: true, signal: listeners.signal }
    let dragging = false
    let moving: string[] = []
    let marker: HTMLElement | undefined
    let pageMarker: HTMLElement | undefined
    let rangeMarker: HTMLElement | undefined
    let movingMultiple = false
    function pageDestination(event: DragEvent) {
      const target = event.target instanceof Element ? event.target.closest<HTMLElement>('[data-page-drop-target]') : null
      const id = target?.dataset.pageDropTarget
      const { pageId, sendToPage, destinations } = pageDropState.current
      if (!id || id === pageId || !sendToPage || !destinations?.some(item => item.id === id)) return null
      const roots = rootBlocks(editor, moving)
      const hasTarget = (block: NoteBlock): boolean => (block.type === 'listvaSubpage' && block.props?.pageId === id) || !!block.children?.some(hasTarget)
      return roots.length && !roots.some(hasTarget) ? { target, id, roots } : null
    }
    function rangeDestination(event: DragEvent) {
      const root = editor.domElement
      const row = event.target instanceof Element ? event.target.closest<HTMLElement>('.bn-block[data-id]') : null
      if (!root || !row || row.closest('.bn-editor') !== root) return
      const anchor = editor.getBlock(row.dataset.id!)
      if (!anchor || anchor.type === 'listvaColumn' || anchor.type === 'listvaColumns' || moving.includes(anchor.id)) return
      for (let parent = editor.getParentBlock(anchor); parent; parent = editor.getParentBlock(parent))
        if (moving.includes(parent.id)) return
      const body = row.querySelector<HTMLElement>(':scope > .bn-block-content,:scope > .bn-toggle-frame > .bn-toggle-slot > .bn-block-content') ?? row
      const rect = body.getBoundingClientRect()
      return { anchor, row, where: event.clientY < (rect.top + rect.bottom) / 2 ? 'before' as const : 'after' as const }
    }
    function clearMarker() {
      pageMarker?.removeAttribute('data-block-page-drop')
      pageMarker = undefined
      marker?.removeAttribute('data-column-drop')
      marker = undefined
      rangeMarker?.removeAttribute('data-range-drop')
      rangeMarker = undefined
    }
    let pressed: { request: Request; x: number; y: number; id: number } | null = null
    function getGrip(event: Event) {
      const grip = event.target instanceof Element ? event.target.closest<HTMLButtonElement>('.block-grip') : null
      return grip?.dataset.blockOwner === owner && grip.dataset.blockId ? grip : null
    }
    function capture(grip: HTMLButtonElement): Request {
      const active = grip.dataset.blockId!
      const ids = selected.current.includes(active)
        ? selected.current
        : editor.isFocused() ? editor.getSelection()?.blocks.map((block) => block.id) : undefined
      const rect = grip.getBoundingClientRect()
      return { ids: ids?.includes(active) ? ids : [active], active, anchor: grip, top: rect.top, left: rect.right + 4 }
    }
    document.addEventListener(
      'pointerdown',
      (event) => {
        const grip = getGrip(event)
        if (!grip || event.button !== 0) return
        if (event.shiftKey || event.ctrlKey || event.metaKey) {
          event.preventDefault()
          event.stopImmediatePropagation()
          selectBlock(grip.dataset.blockId!, event.shiftKey, event.ctrlKey || event.metaKey)
          return
        }
        sideMenu.freezeMenu()
        pressed = { request: capture(grip), x: event.clientX, y: event.clientY, id: event.pointerId }
      },
      options,
    )
    document.addEventListener(
      'pointerup',
      (event) => {
        if (!pressed || pressed.id !== event.pointerId) return
        const { request, x, y } = pressed
        pressed = null
        sideMenu.unfreezeMenu()
        if (Math.hypot(event.clientX - x, event.clientY - y) < 6) open(request)
      },
      options,
    )
    document.addEventListener(
      'pointercancel',
      () => {
        if (pressed) sideMenu.unfreezeMenu()
        pressed = null
      },
      options,
    )
    document.addEventListener(
      'click',
      (event) => {
        const grip = getGrip(event)
        if (grip && event.detail === 0) open(capture(grip))
      },
      options,
    )
    document.addEventListener(
      'dragstart',
      (event) => {
        const grip = getGrip(event)
        const block = grip && editor.getBlock(grip.dataset.blockId!)
        if (!block) return
        moving = pressed?.request.ids ?? capture(grip!).ids
        pressed = null
        dragging = true
        movingMultiple = rootBlocks(editor, moving).length > 1
        if (movingMultiple && event.dataTransfer) {
          // BlockNote's native drag operates on its text selection rather than our block range.
          event.dataTransfer.setData('application/x-inlife-block-range', 'move')
          event.dataTransfer.effectAllowed = 'move'
        } else sideMenu.blockDragStart(event, block)
      },
      options,
    )
    document.addEventListener('dragover', (event) => {
      if (!dragging) return
      const destination = pageDestination(event)
      clearMarker()
      if (destination) {
        event.preventDefault(); event.stopImmediatePropagation()
        if (event.dataTransfer) event.dataTransfer.dropEffect = 'move'
        pageMarker = destination.target
        pageMarker?.setAttribute('data-block-page-drop', '')
        return
      }
      const next = columnDestination(editor, event, moving)
      if (next) {
        event.preventDefault()
        event.stopImmediatePropagation()
        if (event.dataTransfer) event.dataTransfer.dropEffect = 'move'
        marker = next.marker
        marker.dataset.columnDrop = next.side
      } else if (movingMultiple) {
        const range = rangeDestination(event)
        event.stopImmediatePropagation()
        if (range) {
          event.preventDefault()
          if (event.dataTransfer) event.dataTransfer.dropEffect = 'move'
          rangeMarker = range.row
          rangeMarker.dataset.rangeDrop = range.where
        }
      }
    }, options)
    document.addEventListener('drop', (event) => {
      if (!dragging) return
      const destination = pageDestination(event)
      clearMarker()
      if (destination) {
        event.preventDefault(); event.stopImmediatePropagation()
        try { pageDropState.current.sendToPage?.(destination.id, destination.roots, true) }
        catch { pageDropState.current.onError?.('Не удалось перенести блоки на страницу.') }
        paint([]); dragging = false; moving = []; sideMenu.blockDragEnd(); sideMenu.unfreezeMenu()
        return
      }
      const next = columnDestination(editor, event, moving)
      if (!next && !movingMultiple) return
      event.preventDefault()
      event.stopImmediatePropagation()
      if (next) moveIntoColumn(editor, next, moving)
      else {
        const range = rangeDestination(event)
        const roots = rootBlocks(editor, moving)
        if (!range || !roots.length) return
        try {
          editor.transact(() => {
            editor.removeBlocks(roots)
            editor.insertBlocks(roots, range.anchor.id, range.where)
          })
        } catch { pageDropState.current.onError?.('Не удалось переместить выделенные блоки.') }
      }
      paint([])
      dragging = false
      moving = []
      movingMultiple = false
      sideMenu.blockDragEnd()
      sideMenu.unfreezeMenu()
    }, options)
    document.addEventListener(
      'dragend',
      () => {
        if (!dragging) return
        dragging = false
        moving = []
        movingMultiple = false
        clearMarker()
        sideMenu.blockDragEnd()
        sideMenu.unfreezeMenu()
      },
      options,
    )
    document.addEventListener(
      'mousemove',
      (event) => {
        if (sideMenu.menuFrozen || dragging || !(event.target instanceof Element)) return
        const root = editor.domElement
        const pane = root?.closest('.record-template-dialog,.record-preview-center,.side-pane-scroll,.main-shell')
        if (!root || event.target.closest('.bn-side-menu,[data-block-owner]')) return
        if (!pane?.contains(event.target) || event.target.closest('[popover],.topbar')) {
          sideMenu.hideMenuIfNotFrozen()
          return
        }
        const bounds = root.getBoundingClientRect()
        if (event.clientY < bounds.top || event.clientY > bounds.bottom) return
        const outside = event.clientX < bounds.left || event.clientX > bounds.right
        const group = root.querySelector(':scope > .bn-block-group')
        if (!group) return
        const probeX = Math.max(bounds.left + 2, Math.min(event.clientX, bounds.right - 2))
        const probe = outside ? document.elementsFromPoint(probeX, event.clientY)
          .find(node => root.contains(node) && node.closest('.bn-block[data-id]')) : event.target
        let row = probe?.closest<HTMLElement>('.bn-block[data-id]') ?? null

        const inColumn = columnHoverRow(row, event.clientX, event.clientY)
        if (inColumn) row = inColumn
        else if (!outside) return
        else {
          while (row && row.parentElement?.parentElement !== group) {
            row = row.parentElement?.parentElement?.closest<HTMLElement>('.bn-block[data-id]') ?? null
          }
        }
        if (!row?.dataset.id || (sideMenu.store.state?.show && sideMenu.store.state.block.id === row.dataset.id)) return
        const block = editor.getBlock(row.dataset.id)
        if (block?.type === 'listvaColumns' || block?.type === 'listvaColumn') return
        if (block) sideMenu.store.setState({ show: true, block, referencePos: row.getBoundingClientRect() })
      },
      { signal: listeners.signal },
    )
    document.addEventListener(
      'keydown',
      (event) => {
        if (!(event.ctrlKey || event.metaKey) || (event.code !== 'Slash' && event.key !== '/') || !editor.isFocused())
          return
        const root = editor.domElement
        if (!root || !(event.target instanceof Node) || !root.contains(event.target)) return
        const ids = selected.current.length
          ? selected.current
          : (editor.getSelection()?.blocks.map((block) => block.id) ?? [editor.getTextCursorPosition().block.id])
        const anchor = root.querySelector<HTMLElement>('.bn-block[data-id="' + CSS.escape(ids[0]) + '"]') ?? root
        event.preventDefault()
        open({
          ids,
          active: ids[0],
          anchor: root,
          top: anchor.getBoundingClientRect().top,
          left: anchor.getBoundingClientRect().left,
        })
      },
      options,
    )
    return () => { clearMarker(); listeners.abort() }
  }, [editor, owner, sideMenu, open, selected, selectBlock])

  useLayoutEffect(() => {
    const el = box.current
    if (mobile || !request || !el) return
    sideMenu.freezeMenu()
    el.showPopover()
    list.current?.querySelector('button')?.focus({ preventScroll: true })
    const dismissed = () => {
      if (!el.matches(':popover-open')) close()
    }
    const initial = request.anchor.getBoundingClientRect()
    const onPageScroll = (event: Event) => {
      if (event.target instanceof Node && el.contains(event.target)) return
      const position = request.anchor.getBoundingClientRect()
      if (!request.anchor.isConnected || Math.abs(position.top - initial.top) >= 1 || Math.abs(position.left - initial.left) >= 1) close()
    }
    el.addEventListener('toggle', dismissed)
    document.addEventListener('scroll', onPageScroll, true)
    return () => {
      document.removeEventListener('scroll', onPageScroll, true)
      el.removeEventListener('toggle', dismissed)
      if (el.matches(':popover-open')) el.hidePopover()
      sideMenu.unfreezeMenu()
    }
  }, [mobile, request, sideMenu, close])

  useLayoutEffect(() => {
    const panel = box.current
    if (!sheetOpen || !panel) return
    panel.showPopover()
    return () => { if (panel.matches(':popover-open')) panel.hidePopover() }
  }, [sheetOpen])

  useLayoutEffect(() => {
    if (mobile || !request || !list.current) return
    const position = () => {
      const main = list.current
      if (!main) return
      const left = Math.max(8, Math.min(request.left, innerWidth - main.offsetWidth - 8))
      const top = Math.max(8, Math.min(request.top, innerHeight - main.offsetHeight - 8))
      Object.assign(main.style, { left: left + 'px', top: top + 'px' })
      const panel = child.current
      if (!panel) return
      const anchorY = trigger.current?.getBoundingClientRect().top ?? top
      const right = left + main.offsetWidth
      const x =
        right + panel.offsetWidth <= innerWidth - 8
          ? right
          : left - panel.offsetWidth >= 8
            ? left - panel.offsetWidth
            : left
      panel.dataset.overlap = String(x === left)
      Object.assign(panel.style, {
        left: Math.min(x, innerWidth - panel.offsetWidth - 8) + 'px',
        top: Math.max(8, Math.min(anchorY, innerHeight - panel.offsetHeight - 8)) + 'px',
      })
    }
    position()
    const observer = new ResizeObserver(position)
    observer.observe(list.current)
    if (child.current) observer.observe(child.current)
    const main = list.current
    main.addEventListener('scroll', position)
    window.addEventListener('resize', position)
    return () => {
      observer.disconnect()
      main.removeEventListener('scroll', position)
      window.removeEventListener('resize', position)
    }
  }, [mobile, request, sub])

  const blocks = rootBlocks(editor, request?.ids ?? [])
  const hasSync = (block: NoteBlock): boolean => block.type === 'listvaSynced' || !!block.children?.some(hasSync)
  const canSync = blocks.length > 0 && blocks.every(block => {
    if (hasSync(block)) return false
    let parent = editor.getParentBlock(block.id!)
    if (parent?.id !== editor.getParentBlock(blocks[0])?.id) return false
    while (parent && parent.type !== 'listvaSynced') parent = editor.getParentBlock(parent)
    return !parent
  })
  const textBlocks = blocks.filter((b) => convertible.has(b.type))
  const source = blocks.length === 1 && ['image', 'video', 'audio', 'file', 'listvaLiveEmbed'].includes(blocks[0].type) ? blocks[0] : undefined
  const synced = blocks.length === 1 && blocks[0].type === 'listvaSynced' ? blocks[0] : undefined
  const link = blocks.length === 1 && blocks[0].type === 'listvaSubpage' ? blocks[0] : undefined
  function finish(action: () => void) {
    close()
    action()
  }
  function duplicate(ids: string[]) {
    const roots = rootBlocks(editor, ids)
    if (roots.length) editor.insertBlocks(roots.map(copyTree), roots.at(-1)!, 'after')
  }
  function command(name: 'copy' | 'cut') {
    if (!document.execCommand(name))
      onError('Браузер не разрешил доступ к буферу обмена. Используйте Ctrl+C или Ctrl+X в меню блока.')
  }
  useEffect(() => {
    const controller = new AbortController()
    const options = { capture: true, signal: controller.signal }
    function editingInput(target: EventTarget | null) {
      return target instanceof Element && !!target.closest('input,textarea,select')
    }
    function owns(target: EventTarget | null) {
      if (!(target instanceof Element)) return false
      return target.closest('.bn-editor') === editor.domElement ||
        target.closest('[data-block-owner]')?.getAttribute('data-block-owner') === owner
    }
    function clipboard(event: ClipboardEvent) {
      if (!owns(event.target) || editingInput(event.target) || !event.clipboardData) return
      const ids = request?.ids ?? selected.current
      if (!ids.length) return
      const roots = rootBlocks(editor, ids)
      if (!roots.length) return
      const copied = roots.map(copyTree)
      const full = editor.blocksToFullHTML(copied)
      event.clipboardData.setData(mime, JSON.stringify(copied))
      event.clipboardData.setData('blocknote/html', full)
      event.clipboardData.setData('text/html', full)
      event.clipboardData.setData('text/plain', editor.blocksToMarkdownLossy(roots))
      event.preventDefault()
      event.stopImmediatePropagation()
      if (event.type === 'cut') editor.removeBlocks(roots)
      close()
      editor.focus()
    }
    document.addEventListener('copy', clipboard, options)
    document.addEventListener('cut', clipboard, options)
    document.addEventListener(
      'paste',
      (event) => {
        const root = editor.domElement
        if (!root || !(event.target instanceof Element) || event.target.closest('.bn-editor') !== root || editingInput(event.target))
          return
        const transfer = event.clipboardData
        if (!transfer) return
        const roots = rootBlocks(editor, request?.ids ?? selected.current)
        const data = transfer.getData(mime)
        if (!data && (!roots.length || transfer.files.length)) {
          if (roots.length) close()
          return
        }
        let copied: NoteBlock[], html: string
        try {
          const markup = transfer.getData('blocknote/html') || transfer.getData('text/html')
          const plain = transfer.getData('text/plain')
          if (!data && !markup && !plain) return
          const parsed = data ? JSON.parse(data) : markup ? editor.tryParseHTMLToBlocks(markup) : editor.tryParseMarkdownToBlocks(plain)
          if (!Array.isArray(parsed) || !parsed.length) return
          copied = parsed.map(copyTree)
          html = editor.blocksToFullHTML(copied)
        } catch {
          return
        }
        const selection = editor.prosemirrorState.selection
        event.preventDefault()
        event.stopImmediatePropagation()
        try {
          if (roots.length) editor.replaceBlocks(roots, copied)
          else if (!selection.empty) editor.pasteHTML(html, true)
          else {
            const current = editor.getTextCursorPosition().block
            if (current.type === 'paragraph' && !current.content.length && !current.children.length)
              editor.replaceBlocks([current], copied)
            else if (current.content && Array.isArray(current.content) &&
              selection.$from.parentOffset > 0 && selection.$from.parentOffset < selection.$from.parent.content.size)
              editor.pasteHTML(html, true)
            else editor.insertBlocks(copied, current, selection.$from.parentOffset === 0 && current.content ? 'before' : 'after')
          }
          close()
        } catch {
          onError('Не удалось вставить блоки.')
        }
      },
      options,
    )
    document.addEventListener(
      'keydown',
      (event) => {
        if (editingInput(event.target)) return
        if ((event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey && event.code === 'KeyA') {
          const root = editor.domElement
          const target = event.target
          if (!root || !(target instanceof Element) || target.closest('[role=textbox]:not(.bn-editor),dialog:not(.record-preview-center,.record-template-dialog),[popover]')) return
          const pane = root.closest('.side-pane-scroll,.record-template-dialog,.record-preview-center,.main-shell')
          const activePane = target.closest('.side-pane-scroll,.record-template-dialog,.record-preview-center,.main-shell')
          if (target.closest('.bn-editor') && target.closest('.bn-editor') !== root) return
          if (!pane || (activePane ? activePane !== pane : target !== document.body || !pane.matches('.main-shell'))) return
          if (!activePane && document.querySelector('dialog[open],:popover-open')) return
          event.preventDefault()
          event.stopImmediatePropagation()
          window.getSelection()?.removeAllRanges()
          close()
          editor.focus()
          paint(editor.document.map(block => block.id), true)
          return
        }
        if (!owns(event.target)) return
        const ids = request?.ids ?? selected.current
        if (!ids.length) return
        if ((event.ctrlKey || event.metaKey) && event.code === 'KeyD') {
          event.preventDefault()
          event.stopImmediatePropagation()
          duplicate(ids)
          close()
        } else if (event.key === 'Delete' || event.key === 'Backspace') {
          event.preventDefault()
          event.stopImmediatePropagation()
          editor.removeBlocks(rootBlocks(editor, ids))
          close()
          editor.focus()
        } else if (!request && event.key === 'Escape') {
          event.preventDefault()
          close()
        } else if (!request && !event.ctrlKey && !event.metaKey && !event.shiftKey) paint([])
      },
      options,
    )
    return () => controller.abort()
  }, [editor, request, selected, close, paint, owner, onError])

  function showSub(name: Sub, button: HTMLButtonElement, focus = false) {
    trigger.current = button
    if (sub !== name) {
      setSub(name)
      setQuery('')
    }
    if (focus)
      requestAnimationFrame(() =>
        child.current?.querySelector<HTMLElement>('input,button:not(.sub-back),textarea')?.focus({ preventScroll: true }),
      )
  }
  function item(label: string, Icon: LucideIcon, act: () => void, key?: string) {
    return (
      <button
        type="button"
        className="block-action"
        onPointerEnter={(e) => {
          if (e.pointerType === 'mouse' && list.current?.contains(e.currentTarget)) setSub(null)
        }}
        aria-label={label}
        aria-keyshortcuts={key?.replace("Ctrl+", "Control+").replace(/^Del$/, "Delete")}
        onClick={act}
      >
        <Icon />
        {label}
        {key && <kbd>{key}</kbd>}
      </button>
    )
  }
  function branch(label: string, Icon: LucideIcon, name: Sub) {
    return (
      <button
        type="button"
        className="block-action"
        aria-expanded={sub === name}
        aria-haspopup="dialog"
        onPointerEnter={(event) => {
          const bounds = list.current?.getBoundingClientRect()
          if (!mobile && event.pointerType === 'mouse' && bounds && Math.max(bounds.left, innerWidth - bounds.right) >= 236)
            showSub(name, event.currentTarget)
        }}
        onClick={(event) => showSub(name, event.currentTarget, true)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowRight') {
            e.preventDefault()
            showSub(name, e.currentTarget, true)
          }
        }}
      >
        <Icon />
        {label}
        <ChevronRight className="tail" />
      </button>
    )
  }
  function insert(where: 'before' | 'after') {
    const target = where === 'before' ? blocks[0] : blocks.at(-1)
    if (target) {
      const [p] = editor.insertBlocks([{ type: 'paragraph' }], target, where)
      editor.setTextCursorPosition(p)
      editor.focus()
    }
  }
  const aligned = blocks.filter((b) => 'textAlignment' in b.props)
  const possiblePages =
    sub === 'copyTo' || sub === 'moveTo'
      ? destinations
          ?.filter(
            (p) => p.id !== page.id && titleOf(p).toLocaleLowerCase('ru').includes(query.toLocaleLowerCase('ru')),
          )
          .slice(0, 100)
      : []
  return (
    <ControlsOwner.Provider value={owner}>
      {mobile && <MobileBlockTools editor={editor} owner={owner} ids={mobileIds} choose={selectMobile} reportError={onError} />}
      {!mobile && <SideMenuController
        sideMenu={BlockTools}
        floatingUIOptions={{
          useFloatingOptions: {
            middleware: [
              {
                name: 'rowCenter',
                fn: ({ rects, x, y, elements }) => {
                  const grip = elements.floating.querySelector<HTMLElement>('.block-grip')
                  const id = grip?.dataset.blockId
                  const root = editor.domElement
                  const block = id && root && rowElement(root, id)
                  const column = block && gridColumn(block)
                  if (column && column.wrapper.previousElementSibling) {
                    return { x: x + rects.floating.width + 3, y: y - 9 }
                  }
                  const text = block && block.querySelector(':scope > [data-content-type=heading] > .bn-inline-content, :scope > .bn-toggle-frame > .bn-toggle-slot > [data-content-type=heading] > .bn-inline-content')
                  if (text && block) {
                    const range = document.createRange()
                    range.selectNodeContents(text)
                    const line = range.getBoundingClientRect()
                    const origin = block.getBoundingClientRect()
                    if (line.height) return { x, y: y + line.top - origin.top + (line.height - rects.floating.height) / 2 }
                  }
                  return { x, y: y + (rects.reference.height <= 56 ? (rects.reference.height - rects.floating.height) / 2 : 4) }
                },
              },
            ],
          },
        }}
      />}
      {request &&
        createPortal(
          <div
            ref={box}
            popover={mobile ? "manual" : "auto"}
            role="dialog"
            aria-label="Действия блока"
            className={mobile ? "block-menu-layer mobile-block-sheet" : "block-menu-layer"}
            style={mobile ? { height: sheetHeight || undefined } : undefined}
            data-submenu={mobile && !!sub ? "true" : undefined}
            data-block-owner={owner}
            onKeyDown={(event) => {
              if (mobile && event.key === 'Escape' && !sub) {
                event.preventDefault()
                event.stopPropagation()
                dismissSheet()
                return
              }
              if (
                event.key === 'Escape' ||
                (event.key === 'ArrowLeft' && sub && !(event.target instanceof HTMLInputElement))
              ) {
                event.preventDefault()
                event.stopPropagation()
                if (sub) {
                  setSub(null)
                  trigger.current?.focus()
                } else {
                  close()
                  editor.focus()
                }
              }
              if (['ArrowDown', 'ArrowUp'].includes(event.key) && event.target instanceof HTMLButtonElement) {
                const siblings = Array.from(
                  event.target
                    .closest('.block-menu-panel')
                    ?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)') ?? [],
                ).filter((el) => el.offsetHeight > 0)
                const index = siblings.indexOf(event.target)
                event.preventDefault()
                siblings[(index + (event.key === 'ArrowDown' ? 1 : -1) + siblings.length) % siblings.length]?.focus()
              }
            }}
          >
            {mobile && <MobileSheetGrip height={sheetHeight} resize={setSheetHeight} dismiss={dismissSheet}/>}
            <div ref={list} className="block-menu-panel block-actions-popover">
              {blocks.length === 1 && blocks[0].type === 'codeBlock' && <label className="block-code-language">Язык кода
                <select aria-label="Язык кода" value={blocks[0].props.language} onChange={event => {
                  editor.updateBlock(blocks[0], { props: { language: event.currentTarget.value } })
                }}>
                  {Object.entries(codeBlockOptions.supportedLanguages ?? {}).map(([id, language]) =>
                    <option key={id} value={id}>{id === 'text' ? 'Обычный текст' : language.name}</option>)}
                </select>
              </label>}
              {source && editSource && item('Изменить источник', FilePenLine, () => finish(() => editSource(source.id)))}
              {source && (source.type === 'image' || source.type === 'video') && source.props.url && editMediaSize &&
                item('Размер на странице', Scale, () => finish(() => editMediaSize(source.id)))}
              {openAiBlocks && blocks.length > 0 && item('ChatGPT', MessageSquareText, () => finish(() => openAiBlocks(request.ids)))}
              {item(synced ? 'Копировать синхро-блок' : 'Копировать', ClipboardCopy, () => command('copy'), 'Ctrl+C')}
              {item('Вырезать', Scissors, () => command('cut'), 'Ctrl+X')}
              {item('Дублировать', Copy, () => finish(() => duplicate(request.ids)), 'Ctrl+D')}
              {sendToPage && branch('Копия на страницу…', CopyPlus, 'copyTo')}
              {synced && !synced.children.length && item('Добавить текст', Plus, () => finish(() => {
                const current = editor.getBlock(synced.id)
                if (!current) return
                const next = current.children.length ? current : editor.updateBlock(current, { children: [{ type: 'paragraph' }] })
                editor.setTextCursorPosition(next.children[0])
                editor.focus()
              }))}
              {synced && item('Отсоединить от синхронизации', Unlink2, () => finish(() => {
                const current = editor.getBlock(synced.id)
                if (!current) return
                editor.replaceBlocks([current], current.children.length ? current.children : [{ type: 'paragraph' }])
                editor.focus()
              }))}
              {(!!textBlocks.length || canSync) && branch('Преобразовать в', Repeat2, 'convert')}
              {link && branch('Настройка стиля', LayoutTemplate, 'link')}
              {blocks.length === 1 && blocks[0].type === 'listvaCallout' &&
                item('Развернуть в обычные блоки', List, () => finish(() => {
                  editor.replaceBlocks(blocks, blocks[0].children.length ? blocks[0].children : [{ type: 'paragraph' }])
                  editor.focus()
                }))}
              {blocks.length > 1 && blocks.every(block => editor.getParentBlock(block)?.id === editor.getParentBlock(blocks[0])?.id) &&
                item('Объединить в акцентный блок', Lightbulb, () => finish(() => {
                  editor.replaceBlocks(blocks, [{ type: 'listvaCallout', children: blocks }])
                  editor.focus()
                }))}
              {item('Ссылка на блок', Link, () => {
                persistIds()
                const url = new URL(location.href)
                url.searchParams.set('block', request.active)
                url.hash = encodeURIComponent(page.id)
                void navigator.clipboard
                  .writeText(url.href)
                  .then(close, () => onError('Не удалось скопировать ссылку на блок.'))
              })}
              {exportBlocks && item(blocks.length > 1 ? 'Экспорт выделенных блоков' : 'Экспорт блока', ClipboardCopy,
                () => finish(() => exportBlocks(blocks)))}
              {item('Удалить', Trash2, () => finish(() => editor.removeBlocks(blocks)), 'Del')}
              <hr />
              {sendToPage && branch('Переместить в…', FolderInput, 'moveTo')}
              {!!textBlocks.length && branch('Цвет', PaintBucket, 'color')}
              {!!aligned.length && branch('Выравнивание', AlignLeft, 'align')}
              {saveComment &&
                blocks.length === 1 &&
                branch(
                  'Комментарии' +
                    ((page.blockComments?.[request.active]?.length ?? 0) > 0
                      ? ' · ' + page.blockComments![request.active].length
                      : ''),
                  MessageSquare,
                  'comment',
                )}
              <hr />
              {item('Вставить сверху', ArrowUp, () => finish(() => insert('before')))}
              {item('Вставить снизу', ArrowDown, () => finish(() => insert('after')))}
              {blocks.length > 0 && branch('Колонка справа', Columns2, 'column')}
            </div>
            {sub && (
              <div className="block-menu-panel block-submenu" ref={child} role="group" aria-label="Настройки действия">
                <button
                  className="sub-back block-action"
                  onClick={() => {
                    setSub(null)
                    trigger.current?.focus()
                  }}
                >
                  <ChevronLeft />
                  Назад
                </button>
                {sub === 'convert' && canSync && <button className="block-action" type="button" onClick={() => finish(() => {
                  editor.replaceBlocks(blocks, [{ type: 'listvaSynced', props: { syncId: crypto.randomUUID() }, children: blocks }])
                  editor.focus()
                })}><BlockTypeIcon name="synced"/> Синхро-блок</button>}
                {sub === 'convert' && !!textBlocks.length && toSubpage && (
                  <button
                    className="block-action"
                    type="button"
                    onClick={() =>
                      finish(() =>
                        editor.transact(() => {
                          for (const b of textBlocks) {
                            const id = toSubpage(textOf(b.content).trim().split('\n')[0] || 'Новая страница', [
                              copyTree(b),
                            ])
                            editor.updateBlock(b, { type: 'listvaSubpage', props: { pageId: id }, children: [] })
                          }
                        }),
                      )
                    }
                  >
                    <BlockTypeIcon name="subpage" />
                    Страница
                  </button>
                )}
                {sub === 'convert' && !!textBlocks.length &&
                  choices.map(([type, label, icon, level, toggle]) => {
                    const active = textBlocks.every(
                      (b) =>
                        b.type === type &&
                        (!level ||
                          ('level' in b.props && b.props.level === level && !!b.props.isToggleable === !!toggle)),
                    )
                    return (
                      <button
                        key={label}
                        type="button"
                        className="block-action"
                        aria-pressed={active}
                        onClick={() =>
                          finish(() =>
                            editor.transact(() => {
                              for (const b of textBlocks) {
                                if (
                                  b.type === type &&
                                  (!level ||
                                    ('level' in b.props &&
                                      b.props.level === level &&
                                      !!b.props.isToggleable === !!toggle))
                                )
                                  continue
                                if (type === 'listvaCallout') {
                                  editor.updateBlock(b, {
                                    type,
                                    children: [{ type: 'paragraph', content: b.content as never }, ...b.children],
                                  })
                                  continue
                                }
                                const first =
                                  b.type === 'listvaCallout' && b.children[0]?.type === 'paragraph'
                                    ? b.children[0]
                                    : undefined
                                const content = first?.content ?? b.content ?? []
                                editor.updateBlock(b, {
                                  type,
                                  props: {
                                    ...('textColor' in b.props ? { textColor: b.props.textColor } : {}),
                                    ...('backgroundColor' in b.props
                                      ? { backgroundColor: b.props.backgroundColor }
                                      : {}),
                                    ...(level ? { level, isToggleable: !!toggle } : {}),
                                  },
                                  content: type === 'codeBlock' || type === 'listvaFormula' ? textOf(content) : content,
                                  ...(first
                                    ? { children: [...first.children, ...b.children.slice(1)] }
                                    : type === 'listvaMindMap' && !b.children.length
                                      ? { children: [{ type: 'paragraph' }] }
                                      : {}),
                                } as Parameters<typeof editor.updateBlock>[1])
                              }
                            }),
                          )
                        }
                      >
                        <BlockTypeIcon name={icon} />
                        <span className="block-type-label">{blockTypeLabel(icon, label)}</span>
                        {active && <Check className="tail" />}
                      </button>
                    )
                  })}
                {sub === 'align' &&
                  (
                    [
                      ['left', 'По левому краю', AlignLeft],
                      ['center', 'По центру', AlignCenter],
                      ['right', 'По правому краю', AlignRight],
                    ] as const
                  ).map(([v, label, Icon]) => (
                    <button
                      type="button"
                      key={v}
                      className="block-action"
                      onClick={() =>
                        finish(() =>
                          editor.transact(() => {
                            for (const b of aligned) editor.updateBlock(b, { props: { textAlignment: v } })
                          }),
                        )
                      }
                    >
                      <Icon />
                      {label}
                    </button>
                  ))}
                {sub === 'color' && (
                  <>
                    <div className="block-color-tabs">
                      {(['backgroundColor', 'textColor'] as const).map((v) => (
                        <button key={v} type="button" aria-pressed={colorProp === v} onClick={() => setColorProp(v)}>
                          {v === 'textColor' ? 'Текст' : 'Фон'}
                        </button>
                      ))}
                    </div>
                    <div className="color-grid block-color-grid" role="group" aria-label="Палитра блока">{Object.entries(colors).map(([v, label]) => (
                      <button
                        type="button"
                        key={v}
                        className={'color-tile swatch-' + v}
                        title={label}
                        aria-label={label}
                        aria-pressed={textBlocks.every(block => colorProp in block.props &&
                          (block.props as Record<string, unknown>)[colorProp] === v)}
                        onClick={() =>
                          finish(() =>
                            editor.transact(() => {
                              for (const b of textBlocks)
                                if (colorProp in b.props) editor.updateBlock(b, { props: { [colorProp]: v } })
                            }),
                          )
                        }
                      >
                        {colorProp === 'textColor' ? <span aria-hidden="true">A</span> : null}
                      </button>
                    ))}</div>
                  </>
                )}
                {sub === 'link' && link && <PageLinkSettings style={link.props}
                  chooseFormat={mobile} hasCover={!!getPage?.(link.props.pageId)?.cover}
                  change={props => editor.updateBlock(link, { props })} />}
                {sub === 'moveTo' && (
                  <>
                    {item('Переместить вверх', ArrowUp, () => finish(() => editor.moveBlocksUp(request.active)))}
                    {item('Переместить вниз', ArrowDown, () => finish(() => editor.moveBlocksDown(request.active)))}
                    <hr />
                  </>
                )}
                {(sub === 'copyTo' || sub === 'moveTo') && (
                  <>
                    <input
                      type="search"
                      aria-label="Найти страницу назначения"
                      placeholder="Найти страницу"
                      value={query}
                      onChange={(e) => setQuery(e.target.value)}
                    />
                    {possiblePages?.map((p) => (
                      <button
                        type="button"
                        className="block-action"
                        key={p.id}
                        onClick={() =>
                          finish(() => {
                            sendToPage?.(p.id, blocks, sub === 'moveTo')
                          })
                        }
                      >
                        <FileInput />
                        {titleOf(p)}
                      </button>
                    ))}
                    {!possiblePages?.length && <small>Страницы не найдены</small>}
                  </>
                )}
                {sub === 'comment' && (
                  <form
                    className="block-comments"
                    onSubmit={(e) => {
                      e.preventDefault()
                      if (comment.trim()) {
                        persistIds()
                        saveComment?.(request.active, comment.trim())
                        setComment('')
                      }
                    }}
                  >
                    {(page.blockComments?.[request.active] ?? []).map((text, i) => (
                      <p key={i}>{text}</p>
                    ))}
                    <textarea
                      aria-label="Комментарий к блоку"
                      placeholder="Комментарий к блоку"
                      value={comment}
                      onChange={(e) => setComment(e.target.value)}
                    />
                    <button className="button primary small" disabled={!comment.trim()}>
                      Добавить
                    </button>
                  </form>
                )}
                {sub === 'column' && (
                  <button
                    className="block-action"
                    type="button"
                    onClick={() =>
                      finish(() => {
                        const columns = editor.replaceBlocks(blocks, [
                          {
                            type: 'listvaColumns',
                            children: [
                              { type: 'listvaColumn', children: blocks },
                              { type: 'listvaColumn', children: [{ type: 'paragraph' }] },
                            ],
                          },
                        ])
                        const next = columns.insertedBlocks[0]?.children[1]?.children[0]
                        if (next) {
                          editor.setTextCursorPosition(next)
                          editor.focus()
                        }
                      })
                    }
                  >
                    <Columns2 />
                    Добавить колонку справа
                  </button>
                )}
              </div>
            )}
          </div>,
          editor.domElement?.closest('dialog[open]') ?? document.body,
        )}
    </ControlsOwner.Provider>
  )
}
