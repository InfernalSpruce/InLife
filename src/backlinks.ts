import type { Page } from './model'

function pageReferences(blocks: Page['blocks']) {
  const links = new Map<string, number[]>()
  function visit(items: Page['blocks'], parent: number[]) {
    items.forEach((block, index) => {
      const path = [...parent, index]
      function remember(id: string | undefined) {
        if (id && !links.has(id)) links.set(id, path)
      }
      if (block.type === 'listvaSubpage') remember(block.props?.pageId)
      if (Array.isArray(block.content)) {
        for (const inline of block.content) {
          if (!inline || typeof inline !== 'object') continue
          if (inline.type === 'listvaPageLink') remember(inline.props?.pageId)
          if (inline.type === 'link' && inline.href.startsWith('#')) remember(inline.href.slice(1))
        }
      }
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
