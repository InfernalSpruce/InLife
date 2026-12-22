import type { Workspace } from './model'
import { mirrorRecordRelations } from './relationCleanup'
import { copyPageContent, duplicatePageBranch, visibleWorkspacePages } from './pageBranches'

export function duplicateRecords<T extends Pick<Workspace, 'pages' | 'databases'>>(
  workspace: T, databaseId: string, pageIds: string[], author?: string, copyPageId?: string,
): T {
  const database = workspace.databases.find(item => item.id === databaseId)
  if (!database || !pageIds.length) return workspace
  const requested = new Set(pageIds)
  const pages = new Map(visibleWorkspacePages(workspace.pages).map(page => [page.id, page]))
  const originals = database.rows.filter(row => requested.has(row.pageId) && pages.has(row.pageId))
  if (!originals.length || copyPageId && (originals.length !== 1 || workspace.pages.some(page => page.id === copyPageId))) return workspace
  const copies = new Map(originals.map(row => [row.id, { id: crypto.randomUUID(), pageId: copyPageId ?? crypto.randomUUID() }]))
  const pageCopies = new Map(originals.map(row => [row.pageId, copies.get(row.id)!.pageId]))
  const time = new Date().toISOString()
  const newPages = originals.map(row => {
    const source = pages.get(row.pageId)!
    return {
      ...source, ...copyPageContent(source, pageCopies), id: copies.get(row.id)!.pageId,
      parentId: source.parentId && (pageCopies.get(source.parentId) ?? source.parentId),
      favorite: false, createdAt: time, editedAt: time, createdBy: author, editedBy: author,
    }
  })
  const created: typeof database.rows = []
  const newRows = database.rows.flatMap(row => {
    const copy = copies.get(row.id)
    if (!copy) return [row]
    const parentRowId = row.parentRowId && (copies.get(row.parentRowId)?.id ?? row.parentRowId)
    const next = { ...row, ...copy, parentRowId, cells: structuredClone(row.cells) }
    created.push(next)
    return [row, next]
  })
  return mirrorRecordRelations({
    ...workspace, pages: [...workspace.pages, ...newPages],
    databases: workspace.databases.map(item => item.id === databaseId ? { ...item, rows: newRows } : item),
  }, databaseId, created.map(after => ({ after })))
}

export function duplicateWorkspaceItem(workspace: Workspace, pageId: string, copyId: string, author?: string) {
  const database = workspace.databases.find(database => database.rows.some(row => row.pageId === pageId))
  return database ? duplicateRecords(workspace, database.id, [pageId], author, copyId)
    : duplicatePageBranch(workspace, pageId, copyId, author)
}
