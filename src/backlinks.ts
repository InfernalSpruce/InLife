import type { Page } from './model'

export function visitBlockPageLinks(block: Page['blocks'][number], remember: (id: string) => void) {
  if (block.type === 'listvaSubpage' && block.props?.pageId) remember(block.props.pageId)
  function inlineList(value: unknown) {
    if (!Array.isArray(value)) return
    for (const item of value) {
      if (!item || typeof item !== 'object') continue
      if (item.type === 'listvaPageLink' && typeof item.props?.pageId === 'string' && item.props.pageId) remember(item.props.pageId)
      if (item.type === 'link' && typeof item.href === 'string' && item.href.startsWith('#') && item.href.length > 1) remember(item.href.slice(1))
    }
  }
  const content = block.content
  if (content && typeof content === 'object' && !Array.isArray(content) && content.type === 'tableContent') {
    for (const row of content.rows) for (const cell of row.cells) {
      inlineList(cell && typeof cell === 'object' && !Array.isArray(cell) ? cell.content : cell)
    }
  } else inlineList(content)
}

function pageReferences(blocks: Page['blocks']) {
  const links = new Map<string, number[]>()
  function visit(items: Page['blocks'], parent: number[]) {
    items.forEach((block, index) => {
      const path = [...parent, index]
      visitBlockPageLinks(block, id => { if (!links.has(id)) links.set(id, path) })
      if (block.children?.length) visit(block.children, path)
    })
  }
  visit(blocks, [])
  return links
}

const cached = new WeakMap<Page['blocks'], Map<string, number[]>>()

export function backlinksByPage(pages: Page[]) {
  const byPage = new Map<string, { page: Page; path: number[] }[]>()
  for (const page of pages) {
    let links = cached.get(page.blocks)
    if (!links) {
      links = pageReferences(page.blocks)
      cached.set(page.blocks, links)
    }
    for (const [target, path] of links) {
      if (target === page.id) continue
      const references = byPage.get(target)
      if (references) references.push({ page, path })
      else byPage.set(target, [{ page, path }])
    }
  }
  return byPage
}
