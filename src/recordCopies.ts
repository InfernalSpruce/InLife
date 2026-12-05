import { titleOf, type Workspace } from './model'
import { copyPageContent, visibleWorkspacePages } from './pageBranches'

export function duplicateRecords<T extends Pick<Workspace, 'pages' | 'databases'>>(
  workspace: T, databaseId: string, pageIds: string[], author?: string,
): T {
  const database = workspace.databases.find(item => item.id === databaseId)
  if (!database || !pageIds.length) return workspace
  const requested = new Set(pageIds)
  const pages = new Map(visibleWorkspacePages(workspace.pages).map(page => [page.id, page]))
  const originals = database.rows.filter(row => requested.has(row.pageId) && pages.has(row.pageId))
  if (!originals.length) return workspace
  const copies = new Map(originals.map(row => [row.id, { id: crypto.randomUUID(), pageId: crypto.randomUUID() }]))
  const pageCopies = new Map(originals.map(row => [row.pageId, copies.get(row.id)!.pageId]))
  const names = new Set(database.rows.map(row => titleOf(pages.get(row.pageId))))
  const time = new Date().toISOString()
  const newPages = originals.map(row => {
    const source = pages.get(row.pageId)!
    const base = titleOf(source) + ' — копия'
    let title = base
    for (let suffix = 2; names.has(title); suffix++) title = base + ' ' + suffix
    names.add(title)
    return {
      ...source, ...copyPageContent(source, pageCopies), id: copies.get(row.id)!.pageId, title,
      parentId: source.parentId && (pageCopies.get(source.parentId) ?? source.parentId),
      favorite: false, createdAt: time, editedAt: time, createdBy: author, editedBy: author,
    }
  })
  const newRows = database.rows.flatMap(row => {
    const copy = copies.get(row.id)
    if (!copy) return [row]
    const parentRowId = row.parentRowId && (copies.get(row.parentRowId)?.id ?? row.parentRowId)
    return [row, { ...row, ...copy, parentRowId, cells: structuredClone(row.cells) }]
  })
  return {
    ...workspace, pages: [...workspace.pages, ...newPages],
    databases: workspace.databases.map(item => item.id === databaseId ? { ...item, rows: newRows } : item),
  }
}
