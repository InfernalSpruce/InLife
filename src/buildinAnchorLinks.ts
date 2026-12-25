import type { NoteBlock } from './editorSchema'
import type { Page } from './model'

type Inline = Extract<NoteBlock['content'], unknown[]>[number]
export type AnchorPart = Extract<Inline, { type: 'link' | 'listvaPageLink' }>
const anchors = new WeakMap<object, { fallback: AnchorPart; legacy: AnchorPart }>()

export function rememberBuildinAnchor(part: AnchorPart, fallback: AnchorPart, legacy: AnchorPart) {
  anchors.set(part, { fallback, legacy })
}

function rewrite(items: NoteBlock[], transform: (part: Inline) => Inline, legacy = false): NoteBlock[] {
  let modified = false
  const content = (parts: Inline[]) => {
    const next = parts.map(transform)
    return next.some((part, i) => part !== parts[i]) ? next : parts
  }
  const result = items.map(block => {
    let next = block
    if (legacy && block.id?.startsWith('buildin-block-')) next = { ...next, id: undefined }
    if (Array.isArray(block.content)) {
      const parts = content(block.content)
      if (parts !== block.content) next = { ...next, content: parts } as NoteBlock
    } else if (block.content && typeof block.content === 'object' && block.content.type === 'tableContent') {
      const table = block.content
      const rows = table.rows.map(row => {
        const cells = row.cells.map(cell => {
          if (typeof cell !== 'object' || Array.isArray(cell) || !('content' in cell) || !Array.isArray(cell.content)) return cell
          const parts = content(cell.content)
          return parts === cell.content ? cell : { ...cell, content: parts }
        })
        return cells.some((cell, i) => cell !== row.cells[i]) ? { ...row, cells } : row
      })
      if (rows.some((row, i) => row !== table.rows[i])) next = { ...next, content: { ...block.content, rows } } as NoteBlock
    }
    const children = block.children?.length ? rewrite(block.children, transform, legacy) : block.children
    if (children !== block.children) next = { ...next, children }
    modified ||= next !== block
    return next
  })
  return modified ? result : items
}

export function legacyBuildinAnchorBlocks(blocks: NoteBlock[]) {
  return rewrite(blocks, part => typeof part === 'object' && part ? anchors.get(part)?.legacy ?? part : part, true)
}

export function fallbackMissingBuildinAnchors(pages: Page[], previous: Page[]) {
  const retained = new Map(previous.map(page => [page.id, page]))
  const available = new Map(pages.filter(page => !page.trashed).map(page => [page.id, page]))
  const ids = new Map<string, Set<string>>()
  const scan = (blocks: NoteBlock[], set: Set<string>) => {
    for (const block of blocks) {
      if (block.id) set.add(block.id)
      if (block.children) scan(block.children, set)
    }
  }
  const contains = (pageId: string, blockId: string) => {
    if (!ids.has(pageId)) {
      const set = new Set<string>()
      const page = available.get(pageId)
      if (page) scan(page.blocks, set)
      ids.set(pageId, set)
    }
    return ids.get(pageId)!.has(blockId)
  }
  return pages.map(page => {
    const previousPage = retained.get(page.id)
    if (previousPage === page) return page
    const old = previousPage && new Set(previousPage.blocks.map(block => block.id))
    const transform = (part: Inline) => {
      if (typeof part !== 'object' || !part || part.type !== 'listvaPageLink' || !part.props?.blockId) return part
      const fallback = anchors.get(part)?.fallback
      return fallback && !contains(part.props.pageId ?? '', part.props.blockId) ? fallback : part
    }
    const blocks = old ? page.blocks.map(block => old.has(block.id) ? block : rewrite([block], transform)[0]) : rewrite(page.blocks, transform)
    return blocks.every((block, i) => block === page.blocks[i]) ? page : { ...page, blocks }
  })
}
