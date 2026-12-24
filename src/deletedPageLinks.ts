import type { Database } from './model'
import type { NoteBlock } from './editorSchema'

type Inline = Extract<NoteBlock['content'], unknown[]>

export function pruneDeletedPageLinks(blocks: NoteBlock[], removed: ReadonlyMap<string, string>): NoteBlock[] {
  if (!removed.size) return blocks
  function inline(parts: Inline): Inline {
    let changed = false
    const next = parts.flatMap<Inline[number]>(part => {
      if (!part || typeof part === 'string') return [part]
      const id = part.type === 'listvaPageLink' ? part.props?.pageId
        : part.type === 'link' && typeof part.href === 'string' && part.href.startsWith('#') ? part.href.slice(1) : undefined
      if (!id || !removed.has(id) || !('content' in part)) return [part]
      changed = true
      // Retain privately visible generated labels, but keep their reference provenance for public exports.
      if (part.type === 'listvaPageLink' && part.props?.keepInline)
        return [{ ...part, props: { ...part.props, pageId: '' } }]
      return typeof part.content === 'string' ? [part.content] : part.content ?? []
    })
    return changed ? next : parts
  }
  let changed = false
  const next = blocks.map(block => {
    const children = block.children?.length ? pruneDeletedPageLinks(block.children, removed) : block.children
    if (block.type === 'listvaSubpage' && block.props?.pageId && removed.has(block.props.pageId)) {
      changed = true
      return { id: block.id, type: 'paragraph' as const,
        content: block.props.label || removed.get(block.props.pageId) || 'Удалённая страница', children }
    }
    let content = block.content
    if (Array.isArray(content)) content = inline(content)
    else if (content && typeof content === 'object' && content.type === 'tableContent') {
      const current = content
      let touched = false
      const rows = current.rows.map(row => {
        let rowTouched = false
        const cells = row.cells.map(cell => {
          if (Array.isArray(cell)) {
            const next = inline(cell)
            rowTouched ||= next !== cell
            return next
          }
          if (typeof cell !== 'object' || !cell || !Array.isArray(cell.content)) return cell
          const next = inline(cell.content)
          if (next === cell.content) return cell
          rowTouched = true
          return { ...cell, content: next }
        })
        touched ||= rowTouched
        return rowTouched ? { ...row, cells: cells as typeof row.cells } : row
      })
      if (touched) content = { ...current, rows }
    }
    if (content === block.content && children === block.children) return block
    changed = true
    return { ...block, content, children } as NoteBlock
  })
  return changed ? next : blocks
}

export function pruneDeletedTemplateLinks(database: Database, removed: ReadonlyMap<string, string>): Database {
  if (!removed.size || !database.templates?.length) return database
  const templates = database.templates.map(template => {
    const blocks = Array.isArray(template.blocks) ? pruneDeletedPageLinks(template.blocks, removed) : template.blocks
    return blocks === template.blocks ? template : { ...template, blocks }
  })
  return templates.some((template, i) => template !== database.templates![i]) ? { ...database, templates } : database
}
