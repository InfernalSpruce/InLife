import type { Database, Page, Row, Workspace } from './model'
import { sameJson } from './workspacePatch.ts'
import { pruneDeletedRelations } from './relationCleanup.ts'
import { pruneDeletedPageLinks, pruneDeletedTemplateLinks } from './deletedPageLinks.ts'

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

const selectionItems = (value: unknown, relation: boolean) => {
  if (value === undefined) return []
  if (relation && typeof value === 'string') return value ? [value] : []
  return Array.isArray(value) && value.every(item => typeof item === 'string') ? value as string[] : undefined
}

function mergeSelections(before: string[], device: string[], cloud: string[]) {
  const initial = new Set(before), left = new Set(device), right = new Set(cloud)
  return [...new Set([...cloud, ...device])].filter(item => !initial.has(item) || left.has(item) && right.has(item))
}

function tableCellEdits(base: unknown, edited: unknown) {
  if (!object(base) || !object(edited) || base.type !== 'tableContent' || edited.type !== 'tableContent') return
  const { rows, ...schema } = base
  const { rows: next, ...nextSchema } = edited
  if (!sameJson(schema, nextSchema) || !Array.isArray(rows) || !Array.isArray(next) || rows.length !== next.length) return
  const changes = new Map<string, { before: unknown; value: Record<string, unknown> }>()
  for (let row = 0; row < rows.length; row++) {
    if (sameJson(rows[row], next[row])) continue
    if (!object(rows[row]) || !object(next[row])) return
    const { cells, ...rowProps } = rows[row]
    const { cells: current, ...currentProps } = next[row]
    if (!sameJson(rowProps, currentProps) || !Array.isArray(cells) || !Array.isArray(current) || cells.length !== current.length) return
    for (let column = 0; column < cells.length; column++) {
      if (sameJson(cells[column], current[column])) continue
      if (!object(cells[column]) || !object(current[column])) return
      const { content, ...props } = cells[column]
      const { content: updated, ...updatedProps } = current[column]
      if (!Array.isArray(content) || !Array.isArray(updated) || !sameJson(props, updatedProps)) return
      changes.set(row + ':' + column, { before: content, value: current[column] })
    }
  }
  // Without cell IDs a row/column move can look like several text edits. Keep the
  // conservative conflict behavior when changed cells reuse each other's old content.
  const oldContents = new Set([...changes.values()].map(change => JSON.stringify(change.before)))
  if (changes.size > 1 && [...changes.values()].some(change => oldContents.has(JSON.stringify(change.value.content)))) return
  return changes
}

function mergeTableCells(base: unknown, device: unknown, cloud: unknown) {
  const localEdits = tableCellEdits(base, device)
  const remoteEdits = tableCellEdits(base, cloud)
  if (!localEdits?.size || !remoteEdits?.size) return
  let conflict = false
  const table = cloud as { rows: { cells: unknown[] }[] }
  const content = { ...table, rows: table.rows.map((row, i) => ({
    ...row, cells: row.cells.map((cell, j) => {
      const key = i + ':' + j
      const local = localEdits.get(key)
      if (!local) return cell
      if (!remoteEdits.has(key)) return local.value
      if (!sameJson(local.value, cell)) conflict = true
      return cell
    }),
  })) }
  return { content, conflict }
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

function repairDuplicateBlocks(page: Page, cloud: Page, device: Page, base: Page | undefined,
  mergeBlock: (before: Page['blocks'][number], local: Page['blocks'][number], remote: Page['blocks'][number]) => Page['blocks'][number]) {
  type Block = Page['blocks'][number]
  function placements(blocks: Block[]) {
    const parents = new Map<string, Map<string | null, Block | undefined>>()
    function visit(items: Block[], parent: string | null) {
      for (const block of items) {
        if (block.id) {
          const locations = parents.get(block.id) ?? new Map()
          locations.set(parent, locations.has(parent) ? undefined : block)
          parents.set(block.id, locations)
        }
        if (block.children?.length) visit(block.children, block.id ?? null)
      }
    }
    visit(blocks, null)
    return parents
  }
  const parents = placements(page.blocks)
  const duplicates = [...parents].filter(([, locations]) => locations.size > 1)
  const cloudParents = placements(cloud.blocks), deviceParents = placements(device.blocks)
  const baseParents = base && placements(base.blocks)
  const single = (tree: typeof parents | undefined, id: string) => {
    const locations = tree?.get(id)
    return locations?.size === 1 ? locations.entries().next().value : undefined
  }
  function identified(blocks: Block[]) {
    const ids = new Set<string>()
    function visit(items: Block[]): boolean {
      return items.every(block => {
        if (!block.id || ids.has(block.id)) return false
        ids.add(block.id)
        return visit(block.children ?? [])
      })
    }
    return visit(blocks) ? ids : undefined
  }
  function finish(blocks: Block[]) {
    const original = blocks === page.blocks ? page : { ...page, blocks }
    const remoteIds = identified(cloud.blocks), localIds = identified(device.blocks)
    if (!remoteIds || !localIds) return original
    const expected = new Set([...remoteIds, ...localIds].filter(id => {
      if (remoteIds.has(id) && localIds.has(id)) return true
      const old = single(baseParents, id)
      if (!old?.[1]) return true
      const remaining = single(remoteIds.has(id) ? cloudParents : deviceParents, id)
      // A deletion on one side wins over an unchanged block on the other.
      return !!remaining?.[1] && (remaining[0] !== old[0] || !sameJson(remaining[1], old[1]))
    }))
    const actual = identified(blocks)
    if (actual && actual.size === expected.size && [...expected].every(id => actual.has(id))) return original

    // In a complex competing move, pruning one placement can orphan another.
    // Rebuild only this conflicting page with stable cloud positions and merged block bodies.
    function survivingParent(tree: typeof parents, id: string) {
      let parent = single(tree, id)?.[0] ?? null
      while (parent && !expected.has(parent)) parent = single(tree, parent)?.[0] ?? null
      return parent
    }
    const positions = [...expected].map(id => ({ id, parentId: survivingParent(remoteIds.has(id) ? cloudParents : deviceParents, id) }))
    const repaired = repairParentCycles(positions, [...remoteIds].filter(id => expected.has(id))
      .map(id => ({ id, parentId: survivingParent(cloudParents, id) })))
    const byId = new Map(repaired.map(node => [node.id, node.parentId]))
    function group(ids: Iterable<string>) {
      const result = new Map<string | null, string[]>()
      for (const id of ids) {
        if (!byId.has(id)) continue
        const parent = byId.get(id)!
        const members = result.get(parent) ?? []
        members.push(id)
        result.set(parent, members)
      }
      return result
    }
    const groups = group(expected), cloudOrder = group(remoteIds), deviceOrder = group(localIds)
    const body = ({ children: _children, ...rest }: Block) => rest as Block
    function rebuild(parent: string | null): Block[] {
      const siblings = new Map((groups.get(parent) ?? []).map(id => [id, true]))
      return anchorInsertions(cloudOrder.get(parent) ?? [], deviceOrder.get(parent) ?? [], siblings).map(id => {
        const remote = single(cloudParents,id)?.[1], local = single(deviceParents,id)?.[1], old = single(baseParents,id)?.[1]
        const chosen = old && remote && local ? mergeBlock(body(old), body(local), body(remote)) : body((remote ?? local)!)
        const children = rebuild(id)
        return children.length || (remote ?? local)?.children !== undefined ? { ...chosen, children } : chosen
      })
    }
    return { ...page, blocks: rebuild(null) }
  }
  if (!duplicates.length) return finish(page.blocks)
  const preferred = new Map<string, { parent: string | null; content?: Block }>()
  for (const [id, locations] of duplicates) {
    const remote = single(cloudParents, id)
    if (remote && locations.has(remote[0])) preferred.set(id, { parent: remote[0] })
  }
  function safeParent(id: string, parent: string | null) {
    const path = new Set([id])
    while (parent !== null) {
      if (path.has(parent)) return false
      path.add(parent)
      const chosen = preferred.get(parent)
      const location = single(parents, parent)
      if (!chosen && !location) return false
      parent = chosen ? chosen.parent : location![0]
    }
    return true
  }
  function sameShape(a: Block, b: Block): boolean {
    const left = a.children ?? [], right = b.children ?? []
    return !!a.id && a.id === b.id && left.length === right.length && left.every((child, i) => sameShape(child, right[i]))
  }
  for (const [id, locations] of duplicates) {
    const remote = single(cloudParents, id), local = single(deviceParents, id), old = single(baseParents, id)
    if (!preferred.has(id) || !old?.[1] || !local?.[1] || !remote?.[1] || !locations.has(local[0])) continue
    if (sameShape(old[1], local[1]) && sameShape(old[1], remote[1])) {
      const parent = remote[0] === old[0] && local[0] !== old[0] && safeParent(id, local[0]) ? local[0] : remote[0]
      preferred.set(id, { parent, content: mergeBlock(old[1], local[1], remote[1]) })
      continue
    }
    // Prefer a complete independently moved subtree only if its new parent remains reachable.
    if (remote[0] === old[0] && local[0] !== old[0] && sameJson(local[1], old[1]) && safeParent(id, local[0])) {
      preferred.set(id, { parent: local[0], content: remote[1] })
    } else if (local[0] === old[0] && remote[0] !== old[0] && sameJson(remote[1], old[1])) {
      preferred.set(id, { parent: remote[0], content: local[1] })
    }
  }
  if (!preferred.size) return finish(page.blocks)
  function prune(items: Block[], parent: string | null): Block[] {
    const kept = items.flatMap(block => {
      const keep = block.id ? preferred.get(block.id) : undefined
      if (keep && keep.parent !== parent) return []
      if (keep?.content) block = keep.content
      const children = block.children?.length ? prune(block.children, block.id ?? null) : block.children
      return [children === block.children ? block : { ...block, children }]
    })
    return kept.length === items.length && kept.every((block, i) => block === items[i]) ? items : kept
  }
  const blocks = prune(page.blocks, null)
  return finish(blocks)
}

function repairMergedHierarchy(pages: Page[], before: Page[], local: Page[], remote: Page[]) {
  const acyclic = repairParentCycles(pages, remote)
  const reachable = repairRemovedParents(acyclic, before, local, remote)
  return reachable === acyclic ? acyclic : repairParentCycles(reachable, remote)
}

function repairRecordHierarchy(database: Database, cloud?: Database, device?: Database, base?: Database) {
  if (!database.rows.some(row => row.parentRowId)) return database
  const getParent = (row: Row) => ({ id: row.id, row, parentId: row.parentRowId ?? null })
  const ids = new Set(database.rows.map(row => row.id))
  let prior: Map<string, string | undefined> | undefined
  let reparented = false
  const indexed = database.rows.map(row => {
    const entry = getParent(row)
    if (!entry.parentId || ids.has(entry.parentId)) return entry
    prior ??= new Map([...(base?.rows ?? []), ...(device?.rows ?? []), ...(cloud?.rows ?? [])]
      .map(row => [row.id, row.parentRowId]))
    const visited = new Set<string>()
    let parent = entry.parentId
    while (parent && !ids.has(parent) && !visited.has(parent)) {
      visited.add(parent)
      parent = prior.get(parent) ?? ''
    }
    reparented = true
    return { ...entry, parentId: ids.has(parent) ? parent : null }
  })
  const repaired = repairParentCycles(indexed, cloud?.rows.map(getParent) ?? [])
  if (!reparented && repaired === indexed) return database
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
    if (before === undefined && (key === 'templates' || key === 'views') && items(device) && items(cloud))
      return merge([], device, cloud, key, fields)
    if ((key === 'text' || key === 'content' || key === 'title') &&
      typeof before === 'string' && typeof device === 'string' && typeof cloud === 'string') {
      const text = mergeText(before, device, cloud)
      if (text !== undefined) return text
    }
    if (key === 'content' && object(before) && before.type === 'tableContent') {
      const stable = mergeTableCells(before, device, cloud)
      if (stable) {
        conflict ||= stable.conflict
        return stable.content
      }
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
          const left = kind && complete ? selectionItems(a, kind === 'relation') : undefined
          const middle = left && selectionItems(b, kind === 'relation')
          const right = middle && selectionItems(c, kind === 'relation')
          const result = left && middle && right ? mergeSelections(left, middle, right)
            : merge(a, b, c, key, mergeKey === 'database' && key === 'rows' || mergeKey === 'row' && key === 'cells' ? fields : undefined)
          return result === undefined ? [] : [[key, result]]
        }))
    }
    conflict = true
    return cloud ?? device
  }

  if (base) {
    const document = merge(base, local, remote) as Workspace
    const cloudPages = new Map(remote.pages.map(page => [page.id, page]))
    const devicePages = new Map(local.pages.map(page => [page.id, page]))
    const basePages = new Map(base.pages.map(page => [page.id, page]))
    const blockRepaired = document.pages.map(page => {
      const cloud = cloudPages.get(page.id), device = devicePages.get(page.id)
      return cloud && device && page.blocks !== cloud.blocks && page.blocks !== device.blocks ? repairDuplicateBlocks(page, cloud, device, basePages.get(page.id),
        (before, left, right) => merge(before, left, right) as Page['blocks'][number]) : page
    })
    const pages = repairMergedHierarchy(blockRepaired.some((page, i) => page !== document.pages[i]) ? blockRepaired : document.pages,
      base.pages, local.pages, remote.pages)
    const pageIds = new Set(pages.map(page => page.id))
    const removed = new Set(base.pages.filter(page => !pageIds.has(page.id)).map(page => page.id))
    const removedTitles = new Map(base.pages.flatMap(page => removed.has(page.id) ? [[page.id, page.title] as const] : []))
    const unlinked = removed.size ? pages.map(page => {
      const blocks = pruneDeletedPageLinks(page.blocks, removedTitles)
      return blocks === page.blocks ? page : { ...page, blocks }
    }) : pages
    const repairedPages = unlinked.some((page, i) => page !== pages[i]) ? unlinked : pages
    const cloudDatabases = new Map(remote.databases.map(database => [database.id, database]))
    const deviceDatabases = new Map(local.databases.map(database => [database.id, database]))
    const baseDatabases = new Map(base.databases.map(database => [database.id, database]))
    const databases = document.databases.map(database => {
      const reachable = repairRecordHierarchy(database, cloudDatabases.get(database.id), deviceDatabases.get(database.id), baseDatabases.get(database.id))
      return removed.size ? pruneDeletedTemplateLinks(pruneDeletedRelations(reachable, removed), removedTitles) : reachable
    })
    const repaired = repairedPages !== document.pages || databases.some((database, i) => database !== document.databases[i])
    return repaired ? { document: { ...document, pages: repairedPages, databases }, conflict: true } : { document, conflict }
  }

  // Older caches have no ancestor. Keep cloud entities and add device-only entities, repairing inaccessible destinations.
  const addMissing = <T extends { id: string }>(device: T[], cloud: T[]) => {
    const ids = new Set(cloud.map(item => item.id))
    return [...cloud, ...device.filter(item => !ids.has(item.id))]
  }
  const pages = repairMergedHierarchy(addMissing(local.pages, remote.pages), remote.pages, local.pages, remote.pages)
  return { document: { ...remote, pages, databases: addMissing(local.databases, remote.databases) }, conflict: true }
}
