import { portableColumnProps } from './columnWidths'
import { DEFAULT_TABLE_VIEW, titleOf, type Page, type Workspace } from './model'
import { pruneDeletedRelations } from './relationCleanup'
import { hasPageParentCycle } from './pageHierarchy'
import { pruneDeletedPageLinks, pruneDeletedTemplateLinks } from './deletedPageLinks'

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
  let acyclic: boolean | undefined
  return restored.map(page => {
    if (!marked.has(page.id) || !page.parentId) return page
    if (visible.has(page.id) && byId.has(page.parentId)) return page
    const visited = new Set([page.id])
    let ancestorId: string | null = page.parentId
    let parentId: string | null = page.parentId
    while (ancestorId && !visited.has(ancestorId)) {
      const ancestor = byId.get(ancestorId)
      if (!ancestor) break
      if (visible.has(ancestorId) || (marked.has(ancestorId) && (acyclic ??= !hasPageParentCycle(restored)))) {
        return parentId === page.parentId ? page : { ...page, parentId }
      }
      visited.add(ancestorId)
      if (ancestor.trashed) parentId = ancestor.parentId
      ancestorId = ancestor.parentId
    }
    return { ...page, parentId: null }
  })
}

export function emptyWorkspaceTrash(workspace: Workspace, confirmedIds: string[]) {
  const confirmed = new Set(confirmedIds)
  const removed = new Set(workspace.pages.filter(page => page.trashed && confirmed.has(page.id)).map(page => page.id))
  if (!removed.size) return workspace

  const children = new Map<string, string[]>()
  for (const page of workspace.pages) if (page.parentId) {
    const siblings = children.get(page.parentId) ?? []
    siblings.push(page.id)
    children.set(page.parentId, siblings)
  }
  for (const id of removed) for (const child of children.get(id) ?? []) removed.add(child)

  const removedTitles = new Map(workspace.pages.flatMap(page => removed.has(page.id) ? [[page.id, titleOf(page)] as const] : []))
  return { ...workspace, pages: workspace.pages.flatMap(page => {
    if (removed.has(page.id)) return []
    const blocks = pruneDeletedPageLinks(page.blocks, removedTitles)
    return [blocks === page.blocks ? page : { ...page, blocks }]
  }),
    databases: workspace.databases.map(original => {
      const database = pruneDeletedTemplateLinks(original, removedTitles)
      const kept = database.rows.filter(row => !removed.has(row.pageId))
      if (kept.length === database.rows.length) return pruneDeletedRelations(database, removed)
      const byId = new Map(database.rows.map(row => [row.id, row]))
      const rows = kept.map(row => {
        let parentRowId = row.parentRowId
        if (parentRowId) {
          const seen = new Set([row.id])
          while (parentRowId && removed.has(byId.get(parentRowId)?.pageId ?? '')) {
            if (seen.has(parentRowId)) { parentRowId = undefined; break }
            seen.add(parentRowId)
            parentRowId = byId.get(parentRowId)?.parentRowId
          }
          if (parentRowId && seen.has(parentRowId)) parentRowId = undefined
        }
        return parentRowId === row.parentRowId ? row : { ...row, parentRowId }
      })
      return pruneDeletedRelations({ ...database, rows }, removed)
    }),
  }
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
      if (!('blockId' in props && props.blockId)) props.pageId = ids.get(props.pageId) ?? props.pageId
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
