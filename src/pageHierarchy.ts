export function hasPageParentCycle(pages: Iterable<{ id: string; parentId: string | null }>) {
  const parents = new Map(Array.from(pages, page => [page.id, page.parentId]))
  const checked = new Set<string>()
  for (const id of parents.keys()) {
    const path = new Set<string>()
    let next: string | null | undefined = id
    while (next !== null && next !== undefined && !checked.has(next)) {
      if (path.has(next)) return true
      path.add(next)
      next = parents.get(next)
    }
    for (const visited of path) checked.add(visited)
  }
  return false
}

export function hasRecordParentCycle(rows: Iterable<{ id: string; parentRowId?: string }>) {
  return hasPageParentCycle(Array.from(rows, row => ({ id: row.id, parentId: row.parentRowId ?? null })))
}
