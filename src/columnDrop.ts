import { bindWidths } from './columnWidths'
import { rootBlocks, type EditorBlock, type NoteEditor } from './useBlockRange'

export const maxColumns = 5
type Side = 'left' | 'right'
type Destination = { block: EditorBlock; side: Side; marker: HTMLElement }

function columnOf(editor: NoteEditor, block: EditorBlock) {
  let parent = editor.getParentBlock(block)
  while (parent && parent.type !== 'listvaColumn') parent = editor.getParentBlock(parent)
  return parent
}

function wholeColumn(editor: NoteEditor, sources: EditorBlock[], target: EditorBlock) {
  const group = target.type === 'listvaColumn' && editor.getParentBlock(target)
  const column = sources[0] && editor.getParentBlock(sources[0])
  if (!group || group.type !== 'listvaColumns' || !column || column.id === target.id ||
      column.type !== 'listvaColumn' || editor.getParentBlock(column)?.id !== group.id ||
      column.children.length !== sources.length) return
  const selected = new Set(sources.map(block => block.id))
  return column.children.every(block => selected.has(block.id)) ? column : undefined
}

function preserveOrderWidths(editor: NoteEditor, group: EditorBlock | undefined) {
  if (group?.type === 'listvaColumns' && group.props.widths?.trim().startsWith('['))
    editor.updateBlock(group, { props: { widths: bindWidths(group.props.widths, group.children.map(column => column.id)) } })
}

export function columnDestination(editor: NoteEditor, event: DragEvent, ids: string[]): Destination | undefined {
  const root = editor.domElement
  if (!root || !(event.target instanceof Element) ||
      event.target.closest('input,textarea,.database-row-tools,[popover]') ||
      (event.target.closest('button,a') && !event.target.closest('.page-link-block'))) return
  const sourceBox = root.getBoundingClientRect()
  if (event.clientX < sourceBox.left - 18 || event.clientX > sourceBox.right + 18) return
  const blockAt = (element: Element | null) => {
    const row = element?.closest<HTMLElement>('.bn-block[data-id]')
    if (!row || !root.contains(row)) return
    const hit = editor.getBlock(row.dataset.id!)
    if (!hit || hit.type === 'listvaColumn' || hit.type === 'listvaColumns' || ids.includes(hit.id)) return
    return { row, hit }
  }
  const neighbor = blockAt(event.target) ?? blockAt(document.elementFromPoint(event.clientX - 18, event.clientY)) ??
    blockAt(document.elementFromPoint(event.clientX + 18, event.clientY))
  if (!neighbor) return
  const { row: target, hit } = neighbor
  const sources = rootBlocks(editor, ids)
  if (!sources.length || sources.some(source => source.type === 'listvaColumns' || source.type === 'listvaColumn')) return
  for (let ancestor = editor.getParentBlock(hit); ancestor; ancestor = editor.getParentBlock(ancestor)) {
    if (ids.includes(ancestor.id)) return
  }
  for (const source of sources) for (let ancestor = editor.getParentBlock(source); ancestor; ancestor = editor.getParentBlock(ancestor)) {
    if (ancestor.id === hit.id) return
  }
  const column = columnOf(editor, hit)
  const group = column && editor.getParentBlock(column)
  if (column && group?.type === 'listvaColumns' && group.children.length >= maxColumns &&
      !wholeColumn(editor, sources, column)) return
  const marker = column ? root.querySelector<HTMLElement>('.bn-block[data-id="' + CSS.escape(column.id) + '"]') : target
  if (!marker) return
  const bounds = marker.getBoundingClientRect()
  const band = Math.min(42, bounds.width * .19)
  const left = event.clientX >= bounds.left - 18 && event.clientX <= bounds.left + band
  const right = event.clientX <= bounds.right + 18 && event.clientX >= bounds.right - band
  if (!left && !right) return
  if (event.clientY < bounds.top + 3 || event.clientY > bounds.bottom - 3) return
  return { block: column ?? hit, side: left ? 'left' : 'right', marker }
}

export function moveIntoColumn(editor: NoteEditor, destination: Destination, ids: string[]) {
  const sources = rootBlocks(editor, ids)
  const anchor = editor.getBlock(destination.block.id)
  if (!anchor || !sources.length) return
  const oldColumns = new Map<string, string>()
  for (const block of sources) {
    const column = columnOf(editor, block)
    const group = column && editor.getParentBlock(column)
    if (column && group?.type === 'listvaColumns') oldColumns.set(column.id, group.id)
  }
  editor.transact(() => {
    const targetGroup = anchor.type === 'listvaColumn' ? editor.getParentBlock(anchor) : undefined
    preserveOrderWidths(editor, targetGroup)
    for (const id of new Set(oldColumns.values())) if (id !== targetGroup?.id) preserveOrderWidths(editor, editor.getBlock(id))
    const reorder = wholeColumn(editor, sources, anchor)
    if (reorder) {
      editor.removeBlocks([reorder])
      editor.insertBlocks([reorder], anchor, destination.side === 'left' ? 'before' : 'after')
      const moved = editor.getBlock(sources[0].id)
      if (moved) editor.setTextCursorPosition(moved, 'start')
      return
    }
    editor.removeBlocks(sources)
    const incoming = { type: 'listvaColumn' as const, children: sources }
    if (anchor.type === 'listvaColumn') editor.insertBlocks([incoming], anchor, destination.side === 'left' ? 'before' : 'after')
    else {
      const current = { type: 'listvaColumn' as const, children: [anchor] }
      editor.replaceBlocks([anchor], [{ type: 'listvaColumns',
        children: destination.side === 'left' ? [incoming, current] : [current, incoming] }])
    }
    for (const [columnId, groupId] of oldColumns) {
      const column = editor.getBlock(columnId)
      const group = editor.getBlock(groupId)
      if (!column || !group || column.children.length) continue
      if (group.children.length > 2) editor.removeBlocks([column])
      else {
        const kept = group.children.filter(item => item.id !== column.id).flatMap(item => item.children)
        editor.replaceBlocks([group], kept.length ? kept : [{ type: 'paragraph' }])
      }
    }
    const moved = editor.getBlock(sources[0].id)
    if (moved) editor.setTextCursorPosition(moved, 'start')
  })
}
