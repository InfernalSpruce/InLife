import { portableColumnProps } from './columnWidths'
import { DEFAULT_TABLE_VIEW, titleOf, type Page, type Workspace } from './model'

const visibleCache = new WeakMap<Page[], Page[]>()

export function visibleWorkspacePages(pages: Page[]) {
  const cached = visibleCache.get(pages)
  if (cached) return cached
  const byId = new Map(pages.map(page => [page.id, page]))
  const visible = new Map<string, boolean>()
  for (const page of pages) {
    let node: Page | undefined = page
    const path = new Set<string>()
    while (node && !visible.has(node.id) && !path.has(node.id) && !node.trashed) {
      path.add(node.id)
      node = node.parentId ? byId.get(node.parentId) : undefined
    }
    const allowed = node ? visible.get(node.id) ?? false : true
    visible.set(page.id, allowed)
    for (const id of path) visible.set(id, allowed)
  }
  const result = pages.filter(page => visible.get(page.id))
  visibleCache.set(pages, result)
  return result
}

export function restorePages(pages: Page[], ids: string[]) {
  const requested = new Set(ids)
  const marked = new Set(pages.filter(page => page.trashed && requested.has(page.id)).map(page => page.id))
  if (!marked.size) return pages
  const restored = pages.map(page => marked.has(page.id) ? { ...page, trashed: false } : page)
  const byId = new Map(restored.map(page => [page.id, page]))
  const visible = new Set(visibleWorkspacePages(restored).map(page => page.id))
  return restored.map(page => {
    if (!marked.has(page.id) || !page.parentId || visible.has(page.id)) return page
    const visited = new Set([page.id])
    let parentId: string | null = page.parentId
    while (parentId && !visible.has(parentId) && !visited.has(parentId)) {
      visited.add(parentId)
      parentId = byId.get(parentId)?.parentId ?? null
    }
    return { ...page, parentId: parentId && visible.has(parentId) ? parentId : null }
  })
}

export function duplicatePageBranch(workspace: Workspace, pageId: string, copyId: string, author?: string) {
  const pages = visibleWorkspacePages(workspace.pages)
  const root = pages.find(page => page.id === pageId)
  if (!root || workspace.pages.some(page => page.id === copyId)) return workspace
  const byParent = new Map<string, Page[]>()
  for (const page of pages) if (page.parentId) {
    const children = byParent.get(page.parentId) ?? []
    children.push(page)
    byParent.set(page.parentId, children)
  }
  const branch = [root]
  const ids = new Map([[root.id, copyId]])
  for (const page of branch) for (const child of byParent.get(page.id) ?? []) if (!ids.has(child.id)) {
    ids.set(child.id, crypto.randomUUID())
    branch.push(child)
  }

  const sources = new Map(workspace.databases.map(database => [database.id, database.views]))
  const names = new Set(pages.filter(page => page.parentId === root.parentId).map(titleOf))
  const base = titleOf(root) + ' — копия'
  let title = base
  for (let suffix = 2; names.has(title); suffix++) title = base + ' ' + suffix
  const time = new Date().toISOString()
  const copies = branch.map(page => {
    const linkedViews = Object.fromEntries(page.databaseIds.filter(id => sources.has(id))
      .map(id => [id, structuredClone(page.linkedViews?.[id] ?? sources.get(id) ?? [DEFAULT_TABLE_VIEW])]))
    return { ...page, id: ids.get(page.id)!, parentId: page.parentId && (ids.get(page.parentId) ?? page.parentId),
      title: page === root ? title : page.title, ...copyPageContent(page, ids), favorite: false, linkedViews,
      createdAt: time, editedAt: time, createdBy: author, editedBy: author }
  })
  const index = workspace.pages.indexOf(root) + 1
  return { ...workspace, pages: [...workspace.pages.slice(0, index), ...copies, ...workspace.pages.slice(index)] }
}

export function copyPageContent(page: Page, ids: ReadonlyMap<string, string>) {
  function rewriteLinks(value: unknown): unknown {
    if (Array.isArray(value)) return value.map(rewriteLinks)
    if (!value || typeof value !== 'object') return value
    const item = Object.fromEntries(Object.entries(value).map(([key, child]) => [key, rewriteLinks(child)]))
    const props = item.props
    if (item.type === 'listvaPageLink' && props && typeof props === 'object' && 'pageId' in props && typeof props.pageId === 'string') {
      props.pageId = ids.get(props.pageId) ?? props.pageId
    }
    if (item.type === 'link' && typeof item.href === 'string' && item.href.startsWith('#')) {
      const target = ids.get(item.href.slice(1))
      if (target) item.href = '#' + target
    }
    return item
  }
  const comments: NonNullable<Page['blockComments']> = {}
  function blocks(items: Page['blocks']): Page['blocks'] {
    return items.map(block => {
      const id = crypto.randomUUID()
      if (block.id && page.blockComments?.[block.id]) comments[id] = [...page.blockComments[block.id]]
      const props: Record<string, unknown> = { ...portableColumnProps(block) }
      if (block.type === 'listvaSubpage' && block.props?.pageId) props.pageId = ids.get(block.props.pageId) ?? block.props.pageId
      return { ...block, id, props, content: rewriteLinks(block.content), children: block.children && blocks(block.children) } as Page['blocks'][number]
    })
  }
  return { blocks: blocks(page.blocks), blockComments: comments }
}
