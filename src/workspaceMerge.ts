import type { Database, Page, Row, Workspace } from './model'
import { sameJson } from './workspacePatch.ts'
import { pruneDeletedRelations } from './relationCleanup.ts'

const relationMarker = (id: string) => '!buildin-partial:' + id

function object(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function items(value: unknown): value is { id: string }[] {
  return Array.isArray(value) && value.every(item => object(item) && typeof item.id === 'string') &&
    new Set(value.map(item => item.id)).size === value.length
}

function mergeText(before: string, local: string, remote: string) {
  const base = Array.from(before)
  function edit(value: string) {
    const next = Array.from(value)
    let start = 0, end = base.length, rest = next.length
    while (start < end && start < rest && base[start] === next[start]) start++
    while (end > start && rest > start && base[end - 1] === next[rest - 1]) { end--; rest-- }
    return { start, end, insert: next.slice(start, rest) }
  }
  const [first, second] = [edit(local), edit(remote)].sort((a, b) => a.start - b.start)
  if (first.start === second.start || first.end > second.start) return
  return [...base.slice(0, first.start), ...first.insert, ...base.slice(first.end, second.start),
    ...second.insert, ...base.slice(second.end)].join('')
}

function selectionFields(before: unknown, device: unknown, cloud: unknown) {
  function fields(value: unknown) {
    return object(value) && items(value.fields)
      ? new Map(value.fields.map(field => [field.id, field as Record<string, unknown>])) : new Map<string, Record<string, unknown>>()
  }
  const left = fields(device), right = fields(cloud)
  return new Map([...fields(before)].flatMap(([id, field]) => {
    const a = left.get(id), b = right.get(id)
    const { kind, targetDatabaseId } = field
    return (kind === 'relation' || kind === 'multi-select') && a?.kind === kind && b?.kind === kind &&
      a.targetDatabaseId === targetDatabaseId && b.targetDatabaseId === targetDatabaseId ? [[id, kind] as const] : []
  }))
}

const stringList = (value: unknown): value is string[] => Array.isArray(value) && value.every(item => typeof item === 'string')

function mergeSelections(before: string[], device: string[], cloud: string[]) {
  const initial = new Set(before), left = new Set(device), right = new Set(cloud)
  return [...new Set([...cloud, ...device])].filter(item => !initial.has(item) || left.has(item) && right.has(item))
}

function tableCellEdit(base: unknown, edited: unknown) {
  if (!object(base) || !object(edited) || base.type !== 'tableContent' || edited.type !== 'tableContent') return
  const { rows, ...schema } = base
  const { rows: next, ...nextSchema } = edited
  if (!sameJson(schema, nextSchema) || !Array.isArray(rows) || !Array.isArray(next) || rows.length !== next.length) return
  let change: { row: number; column: number; value: Record<string, unknown> } | undefined
  for (let row = 0; row < rows.length; row++) {
    if (sameJson(rows[row], next[row])) continue
    if (!object(rows[row]) || !object(next[row])) return
    const { cells, ...rowProps } = rows[row]
    const { cells: current, ...currentProps } = next[row]
    if (!sameJson(rowProps, currentProps) || !Array.isArray(cells) || !Array.isArray(current) || cells.length !== current.length) return
    for (let column = 0; column < cells.length; column++) {
      if (sameJson(cells[column], current[column])) continue
      if (change || !object(cells[column]) || !object(current[column])) return
      const { content, ...props } = cells[column]
      const { content: updated, ...updatedProps } = current[column]
      if (!Array.isArray(content) || !Array.isArray(updated) || !sameJson(props, updatedProps)) return
      change = { row, column, value: current[column] }
    }
  }
  return change
}

function mergeTableCells(base: unknown, device: unknown, cloud: unknown) {
  const localEdit = tableCellEdit(base, device)
  const remoteEdit = tableCellEdit(base, cloud)
  if (!localEdit || !remoteEdit || (localEdit.row === remoteEdit.row && localEdit.column === remoteEdit.column)) return
  const table = cloud as { rows: { cells: unknown[] }[] }
  return { ...table, rows: table.rows.map((row, i) => i !== localEdit.row ? row :
    { ...row, cells: row.cells.map((cell, j) => j === localEdit.column ? localEdit.value : cell) }) }
}

function anchorInsertions(primary: Iterable<string>, secondary: Iterable<string>, kept: ReadonlyMap<string, unknown>) {
  const anchors = [...primary].filter(id => kept.has(id))
  const anchorIds = new Set(anchors)
  const before = new Map<string, string[]>()
  let gap: string[] = []
  for (const id of secondary) {
    if (!kept.has(id)) continue
    if (anchorIds.has(id)) {
      if (gap.length) { before.set(id, gap); gap = [] }
    } else gap.push(id)
  }
  return [...anchors.flatMap(id => [...(before.get(id) ?? []), id]), ...gap]
}

function repairParentCycles<T extends { id: string; parentId: string | null }>(pages: T[], cloudPages: T[]) {
  const resolved = new Map(pages.map(page => [page.id, page]))
  const cloud = new Map(cloudPages.map(page => [page.id, page.parentId]))
  const checked = new Set<string>()
  let changed = false
  for (const page of pages) {
    const path = new Set<string>()
    let next = resolved.get(page.id)
    while (next && !checked.has(next.id)) {
      if (path.has(next.id)) {
        const order = [...path]
        const cycle = order.slice(order.indexOf(next.id))
        const deviceMoves = cycle.filter(id => resolved.get(id)?.parentId !== cloud.get(id))
        for (const id of deviceMoves.length ? deviceMoves : [next.id]) {
          resolved.set(id, { ...resolved.get(id)!, parentId: deviceMoves.length ? cloud.get(id) ?? null : null })
        }
        changed = true
        path.clear()
        next = resolved.get(page.id)
        continue
      }
      path.add(next.id)
      next = next.parentId === null ? undefined : resolved.get(next.parentId)
    }
    for (const id of path) checked.add(id)
  }
  return changed ? [...resolved.values()] : pages
}

function repairRemovedParents(pages: Page[], base: Page[], local: Page[], remote: Page[]) {
  const index = (list: Page[]) => new Map(list.map(page => [page.id, page]))
  const merged = index(pages), before = index(base), device = index(local), cloud = index(remote)
  function hidden(byId: Map<string, Page>) {
    const memo = new Map<string, boolean>()
    return (id: string) => {
      const visited = new Set<string>()
      let node = byId.get(id)
      while (node && !node.trashed && !memo.has(node.id) && !visited.has(node.id)) {
        visited.add(node.id)
        node = node.parentId ? byId.get(node.parentId) : undefined
      }
      const result = node ? node.trashed === true || (memo.get(node.id) ?? true) : false
      for (const id of visited) memo.set(id, result)
      return result
    }
  }
  const mergedHidden = hidden(merged), deviceHidden = hidden(device), cloudHidden = hidden(cloud)
  const rescue = new Set<string>()
  for (const page of pages) {
    if (!page.parentId) continue
    if (!merged.has(page.parentId)) { rescue.add(page.id); continue }
    if (page.trashed || page.parentId === before.get(page.id)?.parentId || !mergedHidden(page.id)) continue
    if (device.get(page.id)?.parentId === page.parentId && !deviceHidden(page.id) ||
        cloud.get(page.id)?.parentId === page.parentId && !cloudHidden(page.id)) rescue.add(page.id)
  }
  if (!rescue.size) return pages
  return pages.map(page => {
    if (!rescue.has(page.id)) return page
    let ancestor = page.parentId
    while (ancestor && merged.has(ancestor)) {
      if (rescue.has(ancestor)) return page
      ancestor = merged.get(ancestor)?.parentId ?? null
    }
    const original = before.get(page.id)?.parentId
    const fallback = original && merged.has(original) && !mergedHidden(original) ? original : null
    return { ...page, parentId: fallback }
  })
}

function repairMergedHierarchy(pages: Page[], before: Page[], local: Page[], remote: Page[]) {
  const acyclic = repairParentCycles(pages, remote)
  const reachable = repairRemovedParents(acyclic, before, local, remote)
  return reachable === acyclic ? acyclic : repairParentCycles(reachable, remote)
}

function repairRecordCycles(database: Database, cloud?: Database) {
  if (!database.rows.some(row => row.parentRowId)) return database
  const getParent = (row: Row) => ({ id: row.id, row, parentId: row.parentRowId ?? null })
  const indexed = database.rows.map(getParent)
  const repaired = repairParentCycles(indexed, cloud?.rows.map(getParent) ?? [])
  if (repaired === indexed) return database
  return { ...database, rows: repaired.map(({ row, parentId }) => {
    const parentRowId = parentId ?? undefined
    return parentRowId === row.parentRowId ? row : { ...row, parentRowId }
  }) }
}

export function mergeWorkspace(base: Workspace | undefined, local: Workspace, remote: Workspace) {
  let conflict = false

  function merge(before: unknown, device: unknown, cloud: unknown, key?: string, fields?: ReturnType<typeof selectionFields>): unknown {
    if (sameJson(device, cloud) || sameJson(device, before)) return cloud
    if (sameJson(cloud, before)) return device
    if ((key === 'text' || key === 'content' || key === 'title') &&
      typeof before === 'string' && typeof device === 'string' && typeof cloud === 'string') {
      const text = mergeText(before, device, cloud)
      if (text !== undefined) return text
    }
    if (key === 'content' && object(before) && before.type === 'tableContent') {
      const stable = mergeTableCells(before, device, cloud)
      if (stable) return stable
    }
    if (key === 'content' && Array.isArray(before) && Array.isArray(device) && Array.isArray(cloud) &&
      device.length === before.length && cloud.length === before.length &&
      before.every((item, index) => {
        const a = device[index], b = cloud[index]
        return object(item) && object(a) && object(b) && item.type === 'text' && a.type === 'text' && b.type === 'text'
          && sameJson(item.styles, a.styles) && sameJson(item.styles, b.styles)
      })) {
      return before.map((item, index) => merge(item, device[index], cloud[index]))
    }
    if (items(before) && items(device) && items(cloud)) {
      const previous = new Map(before.map(item => [item.id, item]))
      const localItems = new Map(device.map(item => [item.id, item]))
      const remoteItems = new Map(cloud.map(item => [item.id, item]))
      const shared = (id: string) => previous.has(id) && localItems.has(id) && remoteItems.has(id)
      const baseOrder = [...previous.keys()].filter(shared)
      const deviceOrder = [...localItems.keys()].filter(shared)
      const cloudOrder = [...remoteItems.keys()].filter(shared)
      const deviceMoved = !sameJson(baseOrder, deviceOrder)
      const cloudMoved = !sameJson(baseOrder, cloudOrder)
      if (deviceMoved && cloudMoved && !sameJson(deviceOrder, cloudOrder)) conflict = true
      const order = deviceMoved && !cloudMoved ? [localItems, remoteItems] : [remoteItems, localItems]
      const mergedItems = new Map([...new Set(order.flatMap(branch => [...branch.keys()]))].flatMap(id => {
        const a = previous.get(id), b = localItems.get(id), c = remoteItems.get(id)
        if ((key === 'pages' || key === 'rows' || key === 'databases') && a && b && !c) {
          if (!sameJson(a, b)) conflict = true
          return []
        }
        const result = key === 'databases' ? merge(a, b, c, 'database', selectionFields(a, b, c))
          : merge(a, b, c, key === 'rows' ? 'row' : undefined, key === 'rows' ? fields : undefined)
        return result === undefined ? [] : [[id, result] as const]
      }))
      return key === 'blocks' || key === 'children' || key === 'pages' || key === 'rows'
        ? anchorInsertions(order[0].keys(), order[1].keys(), mergedItems).map(id => mergedItems.get(id))
        : [...mergedItems.values()]
    }
    if ((object(before) || before === undefined) && object(device) && object(cloud)) {
      const mergeKey = key
      return Object.fromEntries([...new Set([...Object.keys(before ?? {}), ...Object.keys(device), ...Object.keys(cloud)])]
        .flatMap(key => {
          const get = (source?: Record<string, unknown>) => source && Object.hasOwn(source, key) ? source[key] : undefined
          const a = get(before), b = get(device), c = get(cloud)
          const kind = mergeKey === 'cells' ? fields?.get(key) : undefined
          const marker = relationMarker(key)
          const complete = kind !== 'relation' || ![before, device, cloud].some(value => value && Object.hasOwn(value, marker))
          const result = kind && complete && (a === undefined || stringList(a)) && stringList(b) && stringList(c)
            ? mergeSelections(a ?? [], b, c)
            : merge(a, b, c, key, mergeKey === 'database' && key === 'rows' || mergeKey === 'row' && key === 'cells' ? fields : undefined)
          return result === undefined ? [] : [[key, result]]
        }))
    }
    conflict = true
    return cloud ?? device
  }

  if (base) {
    const document = merge(base, local, remote) as Workspace
    const pages = repairMergedHierarchy(document.pages, base.pages, local.pages, remote.pages)
    const pageIds = new Set(pages.map(page => page.id))
    const removed = new Set(base.pages.filter(page => !pageIds.has(page.id)).map(page => page.id))
    const cloudDatabases = new Map(remote.databases.map(database => [database.id, database]))
    const databases = document.databases.map(database => {
      const reachable = repairRecordCycles(database, cloudDatabases.get(database.id))
      return removed.size ? pruneDeletedRelations(reachable, removed) : reachable
    })
    const repaired = pages !== document.pages || databases.some((database, i) => database !== document.databases[i])
    return repaired ? { document: { ...document, pages, databases }, conflict: true } : { document, conflict }
  }

  // Older caches have no ancestor. Keep cloud entities and add device-only entities, repairing inaccessible destinations.
  const addMissing = <T extends { id: string }>(device: T[], cloud: T[]) => {
    const ids = new Set(cloud.map(item => item.id))
    return [...cloud, ...device.filter(item => !ids.has(item.id))]
  }
  const pages = repairMergedHierarchy(addMissing(local.pages, remote.pages), remote.pages, local.pages, remote.pages)
  return { document: { ...remote, pages, databases: addMissing(local.databases, remote.databases) }, conflict: true }
}
