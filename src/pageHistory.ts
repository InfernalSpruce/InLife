import type { Page } from './model'
import { sameJson as equivalent } from './workspacePatch.ts'

type Block = Page['blocks'][number]
export type PageHistoryBlockSchema = Readonly<Record<string, { content: string; propSchema: Readonly<Record<string, { default: unknown }>> }>>
type Snapshot = Pick<Page, 'title' | 'icon' | 'cover' | 'coverPosition' | 'fullWidth' | 'smallText' | 'font' | 'showOutline' | 'blocks'>
export const pageHistoryProperties = ['title', 'icon', 'cover', 'coverPosition', 'fullWidth', 'smallText', 'font', 'showOutline'] as const
export type PageHistoryProperty = typeof pageHistoryProperties[number]
export type PageHistoryEntry = { id: string; at: number; snapshot: Snapshot }
export type PageHistoryBlockChange = {
  id: string; kind: 'added' | 'removed' | 'changed' | 'moved'; selectable: boolean; insideSyncedBlock: boolean; before?: Block; after?: Block; contentChanged?: boolean; reordered?: boolean
}
export type PageHistoryKind = 'edit' | 'restore'
export type PageHistoryTimeline = { entries: PageHistoryEntry[]; lastAt: number; lastKind: PageHistoryKind }
const historyLimit = 25
export const pageHistoryAgeMs = 30 * 24 * 60 * 60 * 1000
const burstMs = 1800

export function pageHistorySnapshot(page: Page): Snapshot {
  const { title, icon, cover, coverPosition, fullWidth, smallText, font, showOutline, blocks } = page
  return { title, icon, cover, coverPosition, fullWidth, smallText, font, showOutline, blocks }
}

const blockValue = ({ children: _children, ...rest }: Block) => rest

function comparableInline(content: unknown): unknown {
  if (!Array.isArray(content)) return content ?? ''
  if (content.every(item => typeof item === 'string' ||
    item?.type === 'text' && !Object.keys(item.styles ?? {}).length)) {
    return content.map(item => typeof item === 'string' ? item : item.text).join('')
  }
  return content.map(item => {
    if (item?.type === 'listvaPageLink') {
      const { keepInline, blockId, ...props } = item.props ?? {}
      return { ...item, props: { ...props, ...(keepInline ? { keepInline } : {}), ...(blockId ? { blockId } : {}) },
        content: comparableInline(item.content) }
    }
    if (item?.type === 'link') return { ...item, content: comparableInline(item.content) }
    return item
  })
}

const defaultCellProps = { colspan: 1, rowspan: 1, backgroundColor: 'default', textColor: 'default', textAlignment: 'left' }

function comparableTable(content: Block['content']) {
  if (!content || typeof content !== 'object' || Array.isArray(content) || content.type !== 'tableContent') return content
  return {
    ...content,
    headerRows: content.headerRows || undefined,
    headerCols: content.headerCols || undefined,
    columnWidths: content.columnWidths?.some(width => width != null) ? content.columnWidths.map(width => width ?? null) : undefined,
    rows: content.rows.map(row => ({ ...row, cells: row.cells.map(cell => {
      if (!cell || typeof cell !== 'object' || Array.isArray(cell) || !('content' in cell)) {
        return { type: 'tableCell', content: comparableInline(cell) }
      }
      const props = Object.fromEntries(Object.entries(cell.props ?? {}).filter(([key, value]) =>
        !Object.hasOwn(defaultCellProps, key) || !equivalent(value, defaultCellProps[key as keyof typeof defaultCellProps])))
      return { ...cell, content: comparableInline(cell.content), props: Object.keys(props).length ? props : undefined }
    }) })),
  }
}

function comparableBlock(block: Block, schema?: PageHistoryBlockSchema) {
  const value = blockValue(block)
  const type = value.type ?? 'paragraph'
  const definition = schema?.[type]
  if (!definition) return value
  const props = Object.fromEntries(Object.entries(value.props ?? {}).filter(([key, setting]) =>
    !Object.hasOwn(definition.propSchema, key) || !equivalent(setting, definition.propSchema[key].default)))
  const content = definition.content === 'inline' || definition.content === 'plain' ? comparableInline(value.content)
    : definition.content === 'table' ? comparableTable(value.content) : value.content
  return { ...value, type, content, props: Object.keys(props).length ? props : undefined }
}

function equivalentBlocks(left: Block[], right: Block[], schema?: PageHistoryBlockSchema): boolean {
  if (!schema) return equivalent(left, right)
  return left === right || left.length === right.length && left.every((block, index) => {
    const other = right[index]
    return equivalent(comparableBlock(block, schema), comparableBlock(other, schema)) &&
      equivalentBlocks(block.children ?? [], other.children ?? [], schema)
  })
}

function equivalentSnapshots(left: Snapshot, right: Snapshot, schema?: PageHistoryBlockSchema) {
  const { blocks: a, ...leftProps } = left
  const { blocks: b, ...rightProps } = right
  return equivalent(leftProps, rightProps) && equivalentBlocks(a, b, schema)
}

export function addPageHistory(previous: PageHistoryTimeline | undefined, entry: PageHistoryEntry, kind: PageHistoryKind): PageHistoryTimeline {
  const last = previous?.entries[0]
  if (previous && last && kind === 'edit' && previous.lastKind === 'edit' && entry.at >= previous.lastAt &&
    entry.at - previous.lastAt < burstMs && entry.at - last.at < 15000) {
    return { ...previous, lastAt: entry.at }
  }
  const late = previous && entry.at < previous.lastAt
  const lastAt = late ? previous.lastAt : entry.at
  const entries = [entry, ...(previous?.entries ?? [])].filter(item => item.at >= lastAt - pageHistoryAgeMs)
    .sort((a, b) => b.at - a.at).slice(0, historyLimit)
  return { entries, lastAt, lastKind: late ? previous.lastKind : kind }
}

type Location = { block: Block; parent: string | null | undefined; siblings: Block[]; insideSyncedBlock: boolean }
function index(blocks: Block[]) {
  const locations = new Map<string, Location>()
  const repeated = new Set<string>()
  let anonymous = false
  function visit(items: Block[], parent: Location['parent'], synced = false) {
    for (const block of items) {
      const insideSyncedBlock = synced || (block.type === 'listvaSynced' && !!block.props?.syncId)
      if (!block.id) anonymous = true
      else if (locations.has(block.id)) repeated.add(block.id)
      else locations.set(block.id, { block, parent, siblings: items, insideSyncedBlock })
      if (block.children?.length) visit(block.children, block.id || undefined, insideSyncedBlock)
    }
  }
  visit(blocks, null)
  return { locations, repeated, anonymous }
}

function canRestorePosition(id: string, before: Location, after: Location, locations: Map<string, Location>) {
  if (before.parent === after.parent || before.parent === undefined || after.parent === undefined) return false
  let parent = before.parent
  const lineage = new Set([id])
  while (parent !== null) {
    if (lineage.has(parent)) return false
    lineage.add(parent)
    const next = locations.get(parent)?.parent
    if (next === undefined) return false
    parent = next
  }
  return true
}

function stableSiblingIds(previous: Block[], current: Block[]) {
  const ranks = new Map(previous.map((block, rank) => [block.id, rank]))
  const ids = current.map(block => block.id).filter(id => id && ranks.has(id))
  const tails: number[] = []
  const parent: number[] = []
  for (let i = 0; i < ids.length; i++) {
    let lo = 0, hi = tails.length
    const rank = ranks.get(ids[i])!
    while (lo < hi) {
      const mid = (lo + hi) >>> 1
      if (ranks.get(ids[tails[mid]])! < rank) lo = mid + 1
      else hi = mid
    }
    parent[i] = lo > 0 ? tails[lo - 1] : -1
    tails[lo] = i
  }
  const stable = new Set<Block['id']>()
  for (let i = tails[tails.length - 1] ?? -1; i >= 0; i = parent[i]) stable.add(ids[i])
  return stable
}

function insertNearOriginalNeighbors(items: Block[], before: Location, block: Block, usable?: Set<Block['id']>) {
  const start = before.siblings.findIndex(item => item.id === before.block.id)
  const ids = (siblings: Block[]) => siblings.map(item => item.id).filter(id => !usable || usable.has(id))
  const following = new Set(ids(before.siblings.slice(start + 1)))
  const previous = new Set(ids(before.siblings.slice(0, start)))
  let position = items.findIndex(item => following.has(item.id))
  if (position === -1) {
    position = items.length
    for (let i = items.length - 1; i >= 0; i--) {
      if (previous.has(items[i].id)) { position = i + 1; break }
    }
  }
  return [...items.slice(0, position), block, ...items.slice(position)]
}

export function pageHistoryChanges(currentPage: Page, entry: PageHistoryEntry, schema?: PageHistoryBlockSchema) {
  const { blocks: current, ...props } = pageHistorySnapshot(currentPage)
  const { blocks: previous, ...oldProps } = entry.snapshot
  const old = index(previous), now = index(current)
  const fallback = old.anonymous || now.anonymous || !!(old.repeated.size || now.repeated.size)
  const blocks: PageHistoryBlockChange[] = []
  const stableOrders = new WeakMap<Block[], Set<Block['id']>>()
  function orderKept(before: Location, after: Location) {
    let stable = stableOrders.get(before.siblings)
    if (!stable) {
      stable = stableSiblingIds(before.siblings, after.siblings)
      stableOrders.set(before.siblings, stable)
    }
    return stable.has(before.block.id)
  }
  for (const id of new Set([...old.locations.keys(), ...now.locations.keys()])) {
    const before = old.locations.get(id), after = now.locations.get(id)
    const common = { id, before: before?.block, after: after?.block, insideSyncedBlock: !!(before?.insideSyncedBlock || after?.insideSyncedBlock) }
    const present = before ?? after!
    const validParent = !fallback && present.parent !== undefined
    if (before && after) {
      const oldValue = comparableBlock(before.block, schema), newValue = comparableBlock(after.block, schema)
      const edited = !equivalent(oldValue, newValue)
      const reordered = before.parent === after.parent && !orderKept(before, after)
      if (before.parent !== after.parent || reordered) {
        blocks.push({ ...common, kind: 'moved', contentChanged: edited, reordered,
          selectable: validParent && after.parent !== undefined && (edited || reordered || canRestorePosition(id, before, after, now.locations)) })
      } else if (edited) {
        blocks.push({ ...common, kind: 'changed', selectable: validParent, contentChanged: !equivalent(oldValue.content, newValue.content) })
      }
    } else {
      const other = before ? now : old
      const descendants = index(present.block.children ?? [])
      const independent = [...descendants.locations.keys()].every(id => !other.locations.has(id))
      blocks.push({ ...common, kind: before ? 'removed' : 'added',
        selectable: validParent && independent && (present.parent === null || other.locations.has(present.parent!)) })
    }
  }
  const properties = pageHistoryProperties.filter(key => !equivalent(props[key], oldProps[key]))
  return { blocks, properties, propertiesChanged: !!properties.length, requiresFullRestore: fallback && !equivalentBlocks(current, previous, schema) }
}

export function restorePageHistory(currentPage: Page, entry: PageHistoryEntry, blockIds?: readonly string[],
  properties: readonly PageHistoryProperty[] = [], schema?: PageHistoryBlockSchema) {
  if (!blockIds) {
    if (equivalentSnapshots(pageHistorySnapshot(currentPage), entry.snapshot, schema)) return { page: currentPage, skipped: [] as string[] }
    const snapshot = structuredClone(entry.snapshot)
    // Keep parent, trash, database membership and other non-editor references as they are today.
    return { page: { ...currentPage, ...snapshot }, skipped: [] as string[] }
  }
  const diff = pageHistoryChanges(currentPage, entry, schema)
  const changes = new Map(diff.blocks.map(change => [change.id, change]))
  const restoredProps = diff.properties.filter(key => properties.includes(key))
  const old = index(entry.snapshot.blocks).locations
  const live = index(currentPage.blocks).locations
  const reorder = new Set<string>()
  let blocks = currentPage.blocks
  const skipped: string[] = []
  function rewrite(items: Block[], fn: (items: Block[]) => Block[], parent?: string | null, wanted?: string | null): Block[] {
    if (parent === wanted) return fn(items)
    let changed = false
    const rewritten = items.map(block => {
      if (!block.children?.length && block.id !== wanted) return block
      const children = block.children ?? []
      const next = rewrite(children, fn, block.id, wanted)
      if (next === children) return block
      changed = true
      return { ...block, children: next }
    })
    return changed ? rewritten : items
  }
  for (const id of new Set(blockIds)) {
    const change = changes.get(id)
    if (!change?.selectable) { skipped.push(id); continue }
    if (change.reordered && !change.contentChanged) { reorder.add(id); continue }
    const current = index(blocks).locations
    const before = old.get(id), after = current.get(id)
    if ((change.kind === 'changed' || change.kind === 'moved' && change.contentChanged) && before && after) {
      blocks = rewrite(blocks, items => items.map(block => block.id === id
        ? { ...structuredClone(blockValue(before.block)), children: block.children } : block), null, after.parent)
    } else if (change.kind === 'moved' && before && after && canRestorePosition(id, before, after, current)) {
      blocks = rewrite(blocks, items => items.filter(block => block.id !== id), null, after.parent)
      blocks = rewrite(blocks, items => insertNearOriginalNeighbors(items, before, after.block), null, before.parent)
    } else if (change.kind === 'added' && after) {
      blocks = rewrite(blocks, items => items.filter(block => block.id !== id), null, after.parent)
    } else if (change.kind === 'removed' && before && !after && (before.parent === null || current.has(before.parent!))) {
      blocks = rewrite(blocks, items => insertNearOriginalNeighbors(items, before, structuredClone(before.block)), null, before.parent)
    } else if (change.kind === 'removed' ? !after : !!after) skipped.push(id)
  }
  if (reorder.size) {
    const usableOrders = new WeakMap<Block[], Set<Block['id']>>()
    for (const [id, before] of old) if (reorder.has(id)) {
      const after = live.get(id)!
      let usable = usableOrders.get(before.siblings)
      if (!usable) {
        usable = stableSiblingIds(before.siblings, after.siblings)
        usableOrders.set(before.siblings, usable)
      }
      let found = false
      blocks = rewrite(blocks, items => {
        const block = items.find(item => item.id === id)
        if (!block) return items
        found = true
        const next = insertNearOriginalNeighbors(items.filter(item => item !== block), before, block, usable)
        return next.every((item, index) => item === items[index]) ? items : next
      }, null, before.parent)
      if (found) usable.add(id)
      else skipped.push(id)
    }
  }
  if (blocks === currentPage.blocks && !restoredProps.length) return { page: currentPage, skipped }
  const props = Object.fromEntries(restoredProps.map(key => [key, structuredClone(entry.snapshot[key])]))
  return { page: { ...currentPage, ...props, blocks }, skipped }
}

export const hasPageHistoryEdit = (before: Page, after: Page, schema?: PageHistoryBlockSchema) =>
  before.id === after.id && !equivalentSnapshots(pageHistorySnapshot(before), pageHistorySnapshot(after), schema)
