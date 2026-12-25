import type { Database, Page, Row, Workspace } from './model'

type Item = { id: string }
type CollectionPatch<T> = { changed: Record<string, T>; order?: string[] }
type DatabasePatch = { replace: Database } | { metadata: Omit<Database, 'rows'>; rows?: CollectionPatch<Row> }
export type WorkspacePatch = { pages?: CollectionPatch<Page>; databases?: CollectionPatch<DatabasePatch> }

export function sameJson(left: unknown, right: unknown): boolean {
  if (left === right) return true
  if (Array.isArray(left) || Array.isArray(right))
    return Array.isArray(left) && Array.isArray(right) && left.length === right.length &&
      left.every((value, index) => sameJson(value, right[index]))
  if (!left || !right || typeof left !== 'object' || typeof right !== 'object') return false
  const a = left as Record<string, unknown>, b = right as Record<string, unknown>
  const aKeys = Object.keys(a).filter(key => a[key] !== undefined)
  const bKeys = Object.keys(b).filter(key => b[key] !== undefined)
  return aKeys.length === bKeys.length &&
    aKeys.every(key => Object.hasOwn(b, key) && sameJson(a[key], b[key]))
}

function collectionPatch<T extends Item, P>(
  before: T[], after: T[], compareValues: boolean, change: (previous: T | undefined, current: T) => P,
): CollectionPatch<P> | undefined {
  if (before === after) return
  const ordered = before.length !== after.length || after.some((item, index) => item.id !== before[index].id)
  // Most edits keep their collection order. Index by ID only for inserts, deletions and moves.
  const existing = ordered ? new Map<string, T>() : undefined
  if (existing) {
    for (const item of before) existing.set(item.id, item)
    if (existing.size !== before.length) throw new Error('Duplicate workspace IDs')
  }
  const seen = new Set<string>()
  const changed: [string, P][] = []
  for (let index = 0; index < after.length; index++) {
    const item = after[index]
    if (seen.has(item.id)) throw new Error('Duplicate workspace IDs')
    seen.add(item.id)
    const previous = existing ? existing.get(item.id) : before[index]
    if (previous !== item && (!compareValues || !sameJson(previous, item))) changed.push([item.id, change(previous, item)])
  }
  return ordered || changed.length ? { changed: Object.fromEntries(changed), order: ordered ? after.map(item => item.id) : undefined } : undefined
}

export function workspacePatch(before: Workspace, after: Workspace, compareValues = false): WorkspacePatch | undefined {
  try {
    const pages = collectionPatch(before.pages, after.pages, compareValues, (_previous, current) => current)
    const databases = collectionPatch(before.databases, after.databases, compareValues, (previous, current): DatabasePatch => {
      if (!previous) return { replace: current }
      const { rows, ...metadata } = current
      return { metadata, rows: collectionPatch(previous.rows, rows, compareValues, (_previous, currentRow) => currentRow) }
    })
    return { pages, databases }
  } catch {
    return undefined
  }
}
