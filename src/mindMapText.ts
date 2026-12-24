import type { EditorBlock } from './useBlockRange'

type Inline = Extract<EditorBlock['content'], readonly unknown[]>[number]
type Text = Extract<Inline, { type: 'text' }>

const plain = (text: string): Text => ({ type: 'text', text, styles: {} })
const label = (part: Inline) => 'text' in part ? part.text
  : (part.type === 'link' || part.type === 'listvaPageLink') ? part.content.map(text => text.text).join('')
  : part.type === 'listvaInlineEmoji' ? part.props.emoji : ''

export const mindMapText = (content: Inline[]) => content.map(label).join('')

function slicePart(part: Inline, from: number, to: number): Inline {
  if (from === 0 && to === label(part).length) return part
  if ('text' in part) return { ...part, text: part.text.slice(from, to) }
  if ((part.type === 'link' || part.type === 'listvaPageLink')) {
    let offset = 0
    const content = part.content.flatMap(segment => {
      const start = offset
      offset += segment.text.length
      if (to <= start || from >= offset) return []
      return [{ ...segment, text: segment.text.slice(Math.max(0, from - start), to - start) }]
    })
    return { ...part, content }
  }
  return plain(label(part).slice(from, to))
}

export function amendMindMapText(content: Inline[], value: string): Inline[] {
  const previous = mindMapText(content)
  if (previous === value) return content
  if (!value) return []
  if (!content.length) return [plain(value)]
  if (content.length === 1 && content[0].type === 'text') return [{ ...content[0], text: value }]
  const old = Array.from(previous), next = Array.from(value)
  let prefix = 0, suffix = 0
  while (prefix < old.length && prefix < next.length && old[prefix] === next[prefix]) prefix++
  while (suffix < old.length - prefix && suffix < next.length - prefix &&
    old[old.length - 1 - suffix] === next[next.length - 1 - suffix]) suffix++
  const from = old.slice(0, prefix).join('').length
  const end = previous.length - old.slice(old.length - suffix).join('').length
  const inserted = next.slice(prefix, next.length - suffix).join('')
  const before: Inline[] = [], after: Inline[] = []
  let offset = 0
  let replacement: Inline = plain(inserted)
  for (const part of content) {
    const start = offset
    offset += label(part).length
    if (offset > start && start < from) before.push(slicePart(part, 0, Math.min(from, offset) - start))
    if (offset > end && offset > start) after.push(slicePart(part, Math.max(end, start) - start, offset - start))
    if (!inserted || from < start || end > offset || from === end && (from === start || from === offset)) continue
    if ('text' in part) replacement = { ...part, text: inserted }
    if ((part.type === 'link' || part.type === 'listvaPageLink')) {
      const text = slicePart(part, from - start, Math.min(offset, from + 1) - start)
      const styles = (text.type === 'link' || text.type === 'listvaPageLink') ? text.content[0]?.styles : undefined
      replacement = { ...part, content: [{ ...plain(inserted), styles: styles ?? {} }] }
    }
  }
  // Join adjacent fragments of the same link so editing a label keeps it as one link.
  return [...before, ...(inserted ? [replacement] : []), ...after].reduce<Inline[]>((parts, part) => {
    const last = parts.at(-1)
    if (last?.type === 'link' && part.type === 'link' && last.href === part.href)
      parts[parts.length - 1] = { ...last, content: [...last.content, ...part.content] }
    else if (last?.type === 'listvaPageLink' && part.type === 'listvaPageLink' && last.props.pageId === part.props.pageId && !!last.props.keepInline === !!part.props.keepInline)
      parts[parts.length - 1] = { ...last, content: [...last.content, ...part.content] }
    else parts.push(part)
    return parts
  }, [])
}
