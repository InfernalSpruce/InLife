import { useCallback, useEffect, useRef } from 'react'
import { useBlockNoteEditor } from '@blocknote/react'
import { portableColumnProps } from './columnWidths'
import { editorSchema, type NoteBlock } from './editorSchema'

export type NoteEditor = ReturnType<
  typeof useBlockNoteEditor<
    typeof editorSchema.blockSchema,
    typeof editorSchema.inlineContentSchema,
    typeof editorSchema.styleSchema
  >
>
export type EditorBlock = NoteEditor['document'][number]

export function copyTree(block: NoteBlock): NoteBlock {
  const { id: _id, children, ...rest } = block
  return { ...rest, props: portableColumnProps(block), children: children?.map(copyTree) } as NoteBlock
}

export function rootBlocks(editor: NoteEditor, ids: string[]) {
  const selected = new Set(ids)
  return ids.flatMap((id) => {
    const block = editor.getBlock(id)
    if (!block) return []
    let parent = editor.getParentBlock(block)
    while (parent) {
      if (selected.has(parent.id)) return []
      parent = editor.getParentBlock(parent)
    }
    return [block]
  })
}

export function useBlockRange(editor: NoteEditor, owner: string, onMobilePaint?: (ids: string[]) => void) {
  const selected = useRef<string[]>([])
  const paint = useCallback(
    (ids: string[], wholePage = false) => {
      const root = editor.domElement
      if (!root) return
      const surface = root.closest('.notes-editor')
      const wasWholePage = surface?.classList.contains('whole-page-selected') ?? false
      if (wholePage === wasWholePage && ids.length === selected.current.length &&
        ids.every((id, i) => selected.current[i] === id)) return
      surface?.classList.toggle('whole-page-selected', wholePage)
      const prev = new Set(wasWholePage ? [] : selected.current)
      const next = new Set(wholePage ? [] : ids)
      for (const id of new Set([...prev, ...next])) {
        if (prev.has(id) !== next.has(id))
          root
            .querySelector('.bn-block[data-id="' + CSS.escape(id) + '"]')
            ?.classList.toggle('whole-block-selected', next.has(id))
      }
      selected.current = ids
      onMobilePaint?.(ids)
    },
    [editor, onMobilePaint],
  )

  useEffect(() => {
    const root = editor.domElement
    if (!root) return
    const pane = root.closest('.side-pane-scroll, .record-template-dialog, .record-preview-center, .main-shell')
    if (!pane) return
    const controller = new AbortController()
    const options = { capture: true, signal: controller.signal }
    let drag: { x: number; y: number; from: HTMLElement; group: Element; active: boolean } | null = null
    let frame = 0
    let lastY = 0
    const rows = (group: Element) =>
      Array.from(group.querySelectorAll<HTMLElement>(':scope > .bn-block-outer > .bn-block[data-id]'))
    function nearest(group: Element, y: number, x: number) {
      let best: HTMLElement | undefined,
        distance = Infinity
      for (const el of rows(group)) {
        const rect = el.getBoundingClientRect()
        if (!rect.height) continue
        const score = Math.max(rect.top - y, y - rect.bottom, 0) + Math.max(rect.left - x, x - rect.right, 0) * 0.001
        if (score < distance) {
          best = el
          distance = score
        }
      }
      return best
    }
    function extend(y: number) {
      if (!drag) return
      const end = nearest(drag.group, y, drag.x)
      if (!end) return
      const siblings = rows(drag.group)
      const a = siblings.indexOf(drag.from),
        b = siblings.indexOf(end)
      paint(siblings.slice(Math.min(a, b), Math.max(a, b) + 1).map((el) => el.dataset.id!))
    }
    function autoscroll() {
      if (!drag?.active || !pane) return
      const scroll =
        pane.scrollHeight > pane.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(pane).overflowY)
          ? pane
          : document.scrollingElement
      const bounds = pane.getBoundingClientRect()
      const amount =
        lastY < Math.max(0, bounds.top) + 30 ? -14 : lastY > Math.min(innerHeight, bounds.bottom) - 30 ? 14 : 0
      if (amount && scroll) {
        scroll.scrollTop += amount
        extend(lastY)
      }
      frame = requestAnimationFrame(autoscroll)
    }
    document.addEventListener(
      'pointerdown',
      (event) => {
        const target = event.target
        if (!(target instanceof Element)) return
        if (target.closest('[data-block-owner]')?.getAttribute('data-block-owner') === owner) return
        if (onMobilePaint) return
        paint([])
        if (
          event.button !== 0 ||
          event.pointerType === 'touch' ||
          !pane.contains(target) ||
          target.closest(
            'button,input,textarea,select,summary,a,[role=separator],dialog:not(.record-preview-center,.record-template-dialog),[popover],.database,.database-row-gutter,.database-row-tools,.mind-map-widget,.topbar,.page-row-actions',
          )
        )
          return
        const bounds = root.getBoundingClientRect()
        if (event.clientY < bounds.top - 6 || event.clientY > bounds.bottom + 12) return
        const inside = root.contains(target)
        if (!inside && event.clientX > bounds.left && event.clientX < bounds.right && event.clientY < bounds.bottom)
          return
        const block = inside ? target.closest<HTMLElement>('.bn-block[data-id]') : null
        if (inside && block) {
          const content = block.querySelector(':scope > .bn-block-content, :scope > .react-renderer')
          if (content && !content.querySelector('.bn-inline-content') && !content.matches('.bn-inline-content')) return
          if (content) {
            const range = document.createRange()
            range.selectNodeContents(content.querySelector('.bn-inline-content') ?? content)
            if (
              Array.from(range.getClientRects()).some(
                (r) =>
                  event.clientX >= r.left - 2 &&
                  event.clientX <= r.right + 2 &&
                  event.clientY >= r.top &&
                  event.clientY <= r.bottom,
              )
            )
              return
          }
        }
        const group = block?.parentElement?.parentElement ?? root.querySelector(':scope > .bn-block-group')
        if (!group) return
        const from = block ?? nearest(group, event.clientY, event.clientX)
        if (from) drag = { from, group, x: event.clientX, y: event.clientY, active: false }
      },
      options,
    )
    document.addEventListener(
      'pointermove',
      (event) => {
        if (!drag) return
        if (!drag.active && Math.hypot(event.clientX - drag.x, event.clientY - drag.y) < 5) return
        if (!drag.active) {
          drag.active = true
          window.getSelection()?.removeAllRanges()
          root.classList.add('selecting-blocks')
          editor.focus()
          frame = requestAnimationFrame(autoscroll)
        }
        lastY = event.clientY
        event.preventDefault()
        extend(lastY)
      },
      options,
    )
    function end() {
      drag = null
      cancelAnimationFrame(frame)
      root?.classList.remove('selecting-blocks')
    }
    document.addEventListener(
      'selectstart',
      (event) => {
        if (drag?.active) event.preventDefault()
      },
      options,
    )
    document.addEventListener('pointerup', end, options)
    document.addEventListener('pointercancel', end, options)
    window.addEventListener('blur', end, { signal: controller.signal })
    return () => {
      controller.abort()
      end()
    }
  }, [editor, owner, paint, onMobilePaint])

  return { selected, paint }
}
