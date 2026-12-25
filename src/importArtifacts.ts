import type { Page, Workspace } from './model'
import { suggestBuildinCopyTitle } from './buildinTitles.ts'

export type ArtifactKind = 'copy' | 'mixed' | 'text' | 'title'
export type Artifact = { key: string; text: string; kind: ArtifactKind; count: number; sample?: string }
const han = /\p{Script=Han}+/gu
const prose = new Set(['paragraph', 'heading', 'bulletListItem', 'numberedListItem', 'checkListItem', 'toggleListItem', 'quote', 'listvaSharedCheck'])
type Inline = { type?: string; text?: string; content?: unknown }
type Block = { type?: string; content?: unknown; children?: Block[] }

function process(workspace: Workspace, enabled?: ReadonlySet<string>) {
  const found = new Map<string, Artifact>()
  function clean(value: string, context = value, contextOffset = 0, protectTitle = false) {
    // A literal URL/e-mail may be the displayed text rather than a link object.
    if (/(?:[a-z][a-z0-9+.-]*:\/\/|mailto:|www\.|\S@\S|[\p{L}\d-]+\.[\p{L}]{2,}\/)/iu.test(context)) return value
    const mixed = /[\p{Script=Latin}\p{Script=Cyrillic}]/u.test(context) && !/[\p{Script=Hiragana}\p{Script=Katakana}]/u.test(context)
    const result = value.replace(han, (text, offset: number) => {
      const kind: ArtifactKind = protectTitle ? 'text' : mixed && /^(?:副本)+$/u.test(text) ? 'copy' : mixed ? 'mixed' : 'text'
      const key = kind + ':' + text
      const previous = found.get(key)
      if (previous) previous.count++
      else {
        const position = contextOffset + offset
        const sample = kind === 'text' ? undefined : (position > 14 ? '…' : '') +
          context.slice(Math.max(0, position - 14), position + Math.min(text.length, 20) + 14).replace(/\s+/gu, ' ') +
          (position + Math.min(text.length, 20) + 14 < context.length ? '…' : '')
        found.set(key, {key, text, kind, count: 1, sample})
      }
      return kind !== 'text' && enabled?.has(key) ? '' : text
    })
    return result
  }
  function inline(content: unknown): unknown {
    if (typeof content === 'string') return clean(content)
    if (!Array.isArray(content)) return content
    // Keep formatting and IDs; avoid changing link labels which may be URLs.
    const runs = content.map((item: Inline) => item?.type === 'text' && typeof item.text === 'string' ? item.text : ' ')
    const context = runs.join('')
    let offset = 0
    const next = content.map((item: Inline, index) => {
      const start = offset
      offset += runs[index].length
      if (!item || item.type !== 'text' || typeof item.text !== 'string') return item
      const text = clean(item.text, context, start)
      return text === item.text ? item : text ? {...item, text} : undefined
    })
    return next.every((item, index) => item === content[index]) ? content : next.filter((item,index) => item !== undefined || content[index] === undefined)
  }
  function block(item: Block): Block {
    // No executable, formula, link, file metadata, table cell or custom widget edits.
    const content = prose.has(item.type ?? 'paragraph') ? inline(item.content) : item.content
    const children = item.children?.map(block)
    if (content === item.content && (!children || children.every((child, i) => child === item.children?.[i]))) return item
    return {...item, content, ...(children ? {children} : {})}
  }
  const pages = workspace.pages.map(page => {
    if (page.trashed) return page
    const suggested = suggestBuildinCopyTitle(page.title)
    let title = page.title
    if (suggested !== title) {
      // A prefix may be intentional too; each complete title needs its own selection.
      const key = 'title:' + JSON.stringify([page.id, title])
      found.set(key, { key, text: title, kind: 'title', count: 1, sample: title + ' → ' + suggested })
      if (enabled?.has(key)) title = suggested
    } else clean(title, title, 0, true)
    const blocks = page.blocks.map(item => block(item as Block))
    // Never leave an empty title as the result of a clean-up.
    if (title === page.title && blocks.every((item,i) => item === page.blocks[i])) return page
    return {...page, title: title || page.title, blocks: blocks as Page['blocks']}
  })
  return { artifacts: [...found.values()].sort((a,b) => a.kind.localeCompare(b.kind) || b.count - a.count || a.text.localeCompare(b.text)),
    workspace: pages.every((page,i) => page === workspace.pages[i]) ? workspace : {...workspace, pages} }
}
export function scanImportArtifacts(workspace: Workspace) { return process(workspace).artifacts }
export function cleanImportArtifacts(workspace: Workspace, enabled: ReadonlySet<string>) { return process(workspace, enabled).workspace }
