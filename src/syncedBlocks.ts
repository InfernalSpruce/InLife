import { portableColumnProps } from './columnWidths'
import type { NoteBlock } from './editorSchema'
import type { Page } from './model'

export function syncIdOf(block: NoteBlock) {
  return block.type === 'listvaSynced' ? block.props?.syncId ?? '' : ''
}

function instances(blocks: NoteBlock[]): NoteBlock[] {
  return blocks.flatMap(block => syncIdOf(block) ? [block] : block.children?.length ? instances(block.children) : [])
}

function updateTrees(blocks: NoteBlock[], transform: (block: NoteBlock) => NoteBlock, nested = false): NoteBlock[] {
  let changed = false
  const next = blocks.map(block => {
    const isSynced = !!syncIdOf(block)
    const children = block.children?.length ? updateTrees(block.children, transform, nested || isSynced) : block.children
    let normalized = children !== block.children ? { ...block, children } as NoteBlock : block
    if (isSynced && nested) normalized = { id: block.id, type: 'listvaCallout', props: { icon: 'link' }, children }
    else if (isSynced) normalized = transform(normalized)
    changed ||= normalized !== block
    return normalized
  })
  return changed ? next : blocks
}

function withoutBlockIds(blocks: NoteBlock[]): NoteBlock[] {
  return blocks.map(item => {
    const { id: _id, children, ...block } = item
    return { ...block, props: portableColumnProps(item), children: children && withoutBlockIds(children) }
  })
}

function signature(blocks: NoteBlock[] | undefined) {
  return JSON.stringify(withoutBlockIds(blocks ?? []))
}

function replicate(blocks: NoteBlock[], current: NoteBlock[] = [], previous?: NoteBlock[], assignNewIds = true): NoteBlock[] {
  const priorPositions = previous && new Map(previous.map((block, index) => [block.id, index]))
  return blocks.map((block, index) => {
    const oldIndex = priorPositions ? priorPositions.get(block.id) : index
    const match = oldIndex !== undefined && current[oldIndex]?.type === block.type ? current[oldIndex] : undefined
    return {
      ...block, id: match?.id ?? (assignNewIds ? crypto.randomUUID() : undefined), props: portableColumnProps(block),
      children: block.children && replicate(block.children, match?.children, oldIndex === undefined ? undefined : previous?.[oldIndex]?.children, assignNewIds),
    } as NoteBlock
  })
}

export function updateSyncedPages(pages: Page[], original: Page, updated: Page) {
  if (original.blocks === updated.blocks) return pages.map(page => page === original ? updated : page)
  const before = instances(original.blocks)
  const cleanBlocks = updateTrees(updated.blocks, block => block)
  const after = instances(cleanBlocks)
  if (!before.length && !after.length) return pages.map(page => page === original ? updated : page)
  const oldInstances = new Map(before.map(block => [block.id, block]))
  const groups = new Map<string, { blocks: NoteBlock[]; signature: string; previous?: NoteBlock[] }>()
  const incoming: NoteBlock[] = []
  const changedGroups = new Set<string>()
  for (const instance of after) {
    const syncId = syncIdOf(instance)
    const previous = oldInstances.get(instance.id)
    if (!previous || syncIdOf(previous) !== syncId) { incoming.push(instance); continue }
    const value = signature(instance.children)
    if (signature(previous.children) === value) continue
    groups.set(syncId, { blocks: instance.children ?? [], signature: value, previous: previous.children })
    changedGroups.add(syncId)
  }
  const touched = new Set(incoming.map(syncIdOf).filter(id => !groups.has(id)))
  if (touched.size) for (const page of pages) {
    for (const block of instances(page.blocks)) {
      const id = syncIdOf(block)
      if (!touched.delete(id)) continue
      groups.set(id, { blocks: block.children ?? [], signature: signature(block.children) })
    }
    if (!touched.size) break
  }
  for (const block of incoming) {
    const id = syncIdOf(block)
    if (!groups.has(id)) groups.set(id, { blocks: block.children ?? [], signature: signature(block.children) })
  }
  const mirror = (block: NoteBlock) => {
    const source = groups.get(syncIdOf(block))
    return !source || source.signature === signature(block.children) ? block
      : { ...block, children: replicate(source.blocks, block.children, source.previous) } as NoteBlock
  }
  return pages.map(page => {
    const isEdited = page === original
    if (!isEdited && !changedGroups.size) return page
    const base = isEdited ? updated : page
    const blocks = updateTrees(isEdited ? cleanBlocks : page.blocks,
      block => isEdited || changedGroups.has(syncIdOf(block)) ? mirror(block) : block)
    return blocks === base.blocks ? base : { ...base, blocks }
  })
}

export function reconcileImportedSyncCopies(existing: Page[], incoming: Page[]) {
  const targets = new Set(incoming.flatMap(page => instances(page.blocks).map(syncIdOf)))
  if (!targets.size) return incoming
  const originals = new Map<string, { blocks: NoteBlock[]; signature: string }>()
  for (const page of existing) {
    if (page.trashed) continue
    for (const block of instances(page.blocks)) {
      const id = syncIdOf(block)
      if (targets.delete(id)) originals.set(id, { blocks: block.children ?? [], signature: signature(block.children) })
    }
    if (!targets.size) break
  }
  if (!originals.size) return incoming
  return incoming.map(page => {
    const blocks = updateTrees(page.blocks, block => {
      const source = originals.get(syncIdOf(block))
      return source && source.signature !== signature(block.children)
        ? { ...block, children: replicate(source.blocks, block.children, undefined, false) } : block
    })
    return blocks === page.blocks ? page : { ...page, blocks }
  })
}
