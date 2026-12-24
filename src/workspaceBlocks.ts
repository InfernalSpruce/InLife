import { standaloneEmoji } from './emoji'
import { HOME_ID, type Page, type Workspace } from './model'
import { blockPlacements, editorSchema, type NoteBlock } from './editorSchema'

export function identifyImportedBlocks(pageId: string, blocks: NoteBlock[], includeMissing = true) {
  const used = new Set<string>()
  let missing = false
  function scan(items: NoteBlock[]) {
    for (const block of items) {
      if (block.id ? used.has(block.id) : includeMissing) missing = true
      if (block.id) used.add(block.id)
      if (block.children?.length) scan(block.children)
    }
  }
  scan(blocks)
  if (!missing) return blocks
  const assigned = new Set<string>()
  function identify(items: NoteBlock[], path: string): NoteBlock[] {
    let modified = false
    const next = items.map((block, index) => {
      const prefix = path + '-' + index
      let id = block.id
      if (!id || assigned.has(id)) {
        id = prefix
        for (let suffix = 2; used.has(id); suffix++) id = prefix + '-' + suffix
        used.add(id)
      }
      assigned.add(id)
      const children = block.children?.length ? identify(block.children, prefix) : block.children
      if (id === block.id && children === block.children) return block
      modified = true
      return { ...block, id, children }
    })
    return modified ? next : items
  }
  return identify(blocks, 'block-' + pageId)
}

export function prepareWorkspacePage(page: Page, databaseIds: Set<string>, pagesById: ReadonlyMap<string, Page>, legacyLinkRows = false): Page {
  const imported = page.id.startsWith('buildin-')
  let icon = page.icon
  let cover = page.cover
  let modified = false
  let blocks = page.blocks
  if (imported) {
    for (const block of blocks.slice(0, 2)) {
      if (block.type !== 'image' || !block.props?.url?.startsWith('listva-')) continue
      if (block.props.name === 'Иконка' && (!icon || icon === 'file' || icon === 'table')) {
        icon = 'image:' + block.props.url
        blocks = blocks.filter(item => item !== block)
      } else if (block.props.name === 'Обложка' && !cover) {
        cover = block.props.url
        blocks = blocks.filter(item => item !== block)
      }
    }
  }
  modified = blocks !== page.blocks
  function visit(items: NoteBlock[]): NoteBlock[] {
    let changed = false
    const next = items.map(block => {
      if (imported && block.type === 'quote' && Array.isArray(block.content)) {
        const [marker, ...content] = block.content
        if (typeof marker === 'object' && marker?.type === 'text' && /^\p{Extended_Pictographic}[\p{Emoji_Component}\p{Extended_Pictographic}]* $/u.test(marker.text)) {
          changed = true
          return { id: block.id, type: 'listvaCallout' as const, props: { ...block.props, icon: marker.text.trim() },
            children: [{ type: 'paragraph' as const, content }, ...visit(block.children ?? [])] }
        }
      }
      const children = block.children?.length ? visit(block.children) : block.children
      if (block.type === 'heading' && (block.props?.level ?? 1) > 4) {
        changed = true
        block = { ...block, props: { ...block.props, level: 4 } }
      }
      if (block.type === 'paragraph' && !children?.length) {
        const parts = block.content
        const plain = typeof parts === 'string' ? parts : Array.isArray(parts) && parts.every(part =>
          typeof part === 'string' || part.type === 'text' && !Object.keys(part.styles ?? {}).length)
          ? parts.map(part => typeof part === 'string' ? part : 'text' in part ? part.text : '').join('') : undefined
        const emoji = standaloneEmoji(plain)
        if (emoji) {
          changed = true
          return { id: block.id, type: 'listvaEmoji' as const, props: { ...block.props, emoji } }
        }
      }
      if (!Array.isArray(block.content)) {
        if (children === block.children) return block
        changed = true
        return { ...block, children }
      }
      let converted = false
      const content = block.content.map(part => {
        if (typeof part !== 'object' || part === null || part.type !== 'link') return part
        const destination = part.href.startsWith('#') ? part.href.slice(1) : ''
        if (!pagesById.has(destination)) return part
        converted = true
        return { type: 'listvaPageLink' as const, props: { pageId: destination, keepInline: false, blockId: '' }, content: part.content }
      })
      if (imported && block.type === 'paragraph' && !children?.length) {
        const parts = content.filter(part => typeof part !== 'string'
          ? part.type !== 'text' || !!part.text.trim() : !!part.trim())
        const only = parts.length === 1 ? parts[0] : undefined
        if (typeof only === 'object' && only?.type === 'listvaPageLink' && !only.props?.keepInline && only.props?.pageId && Array.isArray(only.content)) {
          const destination = pagesById.get(only.props.pageId)
          const styled = only.content.some(part => Object.keys(part.styles ?? {}).length)
            || Object.entries(block.props ?? {}).some(([key, value]) => value !== undefined
              && value !== (editorSchema.blockSchema.paragraph.propSchema as Record<string, { default: unknown }>)[key]?.default)
          if (destination && (legacyLinkRows || !styled)) {
            const text = only.content.map(part => part.text).join('').trim()
            changed = true
            return { id: block.id, type: 'listvaSubpage' as const,
              props: { pageId: destination.id, appearance: 'row', label: text === destination.title.trim() ? '' : text } }
          }
        }
      }
      if (!converted && children === block.children) return block
      changed = true
      return { ...block, children, content } as NoteBlock
    })
    if (!imported) return changed ? next : items
    const cards = new Set(next.flatMap(block => block.type === 'listvaSubpage' && (block.props?.appearance ?? 'row') !== 'row'
      && block.props?.pageId ? [block.props.pageId] : []))
    const seen = new Set<string>()
    const deduplicated = next.filter(block => {
      if (block.type !== 'listvaSubpage' || (block.props?.appearance ?? 'row') !== 'row' || !block.props?.pageId || block.props.label) return true
      const target = block.props.pageId
      if (cards.has(target) || seen.has(target)) return false
      seen.add(target)
      return true
    })
    return changed || deduplicated.length !== next.length ? deduplicated : items
  }
  const normalized = visit(blocks)
  const normalizedChanged = normalized !== blocks
  modified ||= normalizedChanged
  blocks = normalized
  const existing = blockPlacements(blocks).databases
  const missing = page.databaseIds.filter(id => databaseIds.has(id) && !existing.has(id))
  if (missing.length) {
    modified = true
    blocks = [...blocks, ...missing.map(id => ({
      id: 'database-' + page.id + '-' + id,
      type: 'listvaDatabase' as const, props: { databaseId: id },
    }))]
  }
  if (imported) {
    const identified = identifyImportedBlocks(page.id, blocks, normalizedChanged)
    modified ||= identified !== blocks
    blocks = identified
  }
  return modified ? { ...page, blocks, icon, cover } : page
}

export function prepareWorkspaceBlocks(workspace: Workspace): Workspace {
  const databaseIds = new Set(workspace.databases.map(database => database.id))
  const pagesById = new Map(workspace.pages.map(page => [page.id, page]))
  let changed = false
  const retireHome = workspace.pages.some(page => page.id === HOME_ID && page.trashed === undefined && /^мо[ёе] пространство$/iu.test(page.title.trim()))
  const pages = workspace.pages.map(page => {
    const existing = retireHome && page.id === HOME_ID ? { ...page, trashed: true, favorite: false }
      : retireHome && page.parentId === HOME_ID ? { ...page, parentId: null } : page
    const prepared = prepareWorkspacePage(existing, databaseIds, pagesById)
    changed ||= page !== prepared
    return prepared
  })
  return changed ? { ...workspace, pages } : workspace
}
