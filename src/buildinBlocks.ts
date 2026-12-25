import type { NoteBlock } from './editorSchema'
import { buildinId } from './buildinIds'
import { blockColors } from './blockColors'
import { liveServiceLink, liveServices, providerVideo, type LiveService } from './embeddedSources'

type Dict = Record<string, unknown>
export const isBuildinDiscarded = (value: Dict) => value.in_trash === true || value.archived === true
export const buildinObject = (value: unknown): Dict => value && typeof value === 'object' && !Array.isArray(value) ? value as Dict : {}
const text = (value: unknown) => typeof value === 'string' ? value : ''
const list = (value: unknown) => Array.isArray(value) ? value : []

export function buildinUrl(raw: unknown, inline = false) {
  if (typeof raw !== 'string' || !raw) return
  try {
    const url = new URL(raw)
    if (url.username || url.password || url.href.length > 4096) return
    if (url.protocol === 'https:' || inline && ['http:', 'mailto:', 'tel:'].includes(url.protocol)) return url.href
  } catch { }
}

function plainWebLink(raw: unknown) {
  const url = buildinUrl(raw, true)
  return url?.startsWith('http://') ? url : undefined
}

const backgroundAliases: Record<string, string> = {
  light_yellow: 'yellow', light_green: 'green', light_blue: 'blue', light_purple: 'purple', light_red: 'red',
  yellow_green: 'green', green_blue: 'blue', blue_purple: 'purple', purple_red: 'pink', red_orange: 'orange',
}
function color(value: string) {
  return value && value !== 'default' && Object.hasOwn(blockColors, value) ? value : undefined
}
function colors(value: Dict) {
  const legacy = text(value.color)
  const background = text(value.background_color ?? (legacy.endsWith('_background') ? legacy.slice(0, -11) : ''))
  return {
    textColor: color(text(value.text_color ?? (!legacy.endsWith('_background') ? legacy : ''))),
    backgroundColor: color(backgroundAliases[background] ?? background),
  }
}

export const unnamedBuildinReferences = new WeakSet<object>()

export function buildinInline(input: unknown) {
  const value = typeof input === 'string' ? [{ plain_text: input }] : list(input)
  return value.map(part => {
    const raw = buildinObject(part)
    const source = buildinObject(raw.text)
    const equation = buildinObject(raw.equation)
    const mention = buildinObject(raw.mention)
    const page = buildinId(buildinObject(mention.page).id ?? mention.page_id ?? (mention.type === 'page' ? mention.id : undefined))
    const database = buildinId(buildinObject(mention.database).id ?? mention.database_id ?? (mention.type === 'database' ? mention.id : undefined))
    const mentionBlock = buildinObject(mention.block)
    const anchor = buildinId(mentionBlock.id ?? mention.block_id ?? (mention.type === 'block' ? mention.id : undefined) ?? buildinObject(mention.page).block_id)
    const anchorPage = page ?? buildinId(mentionBlock.page_id ?? mentionBlock.pageId ?? mention.page_id ?? mention.pageId)
    const href = buildinUrl(raw.href, true) ?? buildinUrl(buildinObject(source.link).url, true)
    const targetUrl = href && /^https:\/\/(?:[a-z0-9-]+\.)?buildin\.ai\//i.test(href) ? new URL(href) : undefined
    const explicitAnchor = buildinId(targetUrl?.hash.slice(1)) ?? buildinId(targetUrl?.searchParams.get('block'))
    const suppliedLabel = text(raw.plain_text) || text(source.content) || text(equation.expression)
    const label = suppliedLabel
      || (page ? 'Страница Buildin' : database ? 'База Buildin' : '')
    if (!label) return
    const style = buildinObject(raw.annotations)
    const { textColor, backgroundColor } = colors(style)
    const item = { type: 'text' as const, text: label, styles: {
      ...(style.bold === true && { bold: true as const }), ...(style.italic === true && { italic: true as const }),
      ...(style.underline === true && { underline: true as const }), ...(style.strikethrough === true && { strike: true as const }),
      ...((style.code === true || raw.type === 'equation') && { code: true as const }),
      ...(textColor && { textColor }), ...(backgroundColor && { backgroundColor }),
    } }
    if (href && explicitAnchor) return { type: 'link' as const, href, content: [item] }
    if (anchor && anchorPage) return { type: 'link' as const, href: 'https://buildin.ai/' + anchorPage + '#' + anchor, content: [item] }
    if (page || database) {
      const reference = { type: 'listvaPageLink' as const, props: { pageId: (page ?? database)!, keepInline: true, blockId: '' }, content: [item] }
      if (!suppliedLabel) unnamedBuildinReferences.add(reference)
      return reference
    }
    return href ? { type: 'link' as const, href, content: [item] } : item
  }).filter(part => part !== undefined)
}

const plain = (input: unknown) => buildinInline(input).map(part => part.type === 'text' ? part.text : part.content[0].text).join('')
const link = (href: string, label: string) => ({ type: 'link' as const, href, content: [{ type: 'text' as const, text: label, styles: {} }] })
const codeAliases: Record<string, string> = { 'plain text': 'text', 'c++': 'cpp', 'c#': 'csharp', shell: 'bash', 'shell session': 'bash' }

function mapTree(input: unknown, truncated: () => NoteBlock, limit: number, depth = 0): NoteBlock | undefined {
  if (depth >= limit) return truncated()
  const value = buildinObject(input)
  const run = buildinInline(value.rich_text)
  const label = text(value.text) || plain(value.text) || text(value.title) || plain(value.title) || text(value.label)
  if (!run.length && !label && !Array.isArray(value.children)) return
  const children = list(value.children).map(child => mapTree(child, truncated, limit, depth + 1)).filter((child): child is NoteBlock => !!child)
  return { type: 'paragraph', props: colors(value), content: run.length ? run : label, children }
}

export function buildinBlock(type: string, value: Dict, children: NoteBlock[] | undefined,
  note: (warning: string) => void, sourceUrl: string, widths: number[] = [], syncId?: string, depth = 0): NoteBlock {
  const content = buildinInline(value.rich_text)
  const props = colors(value)
  switch (type) {
    case 'paragraph': return { type, props, content, children }
    case 'bulleted_list_item': return { type: 'bulletListItem', props, content, children }
    case 'numbered_list_item': return { type: 'numberedListItem', props, content, children }
    case 'to_do': return { type: 'checkListItem', props: { ...props, checked: value.checked === true }, content, children }
    case 'toggle': return { type: 'toggleListItem', props, content, children }
    case 'quote': return { type, props, content, children }
    case 'divider': return { type }
    case 'code': {
      const language = text(value.language).trim().toLowerCase()
      const caption = buildinInline(value.caption)
      return { type: 'codeBlock', props: { language: codeAliases[language] ?? (language || 'text') }, content: plain(value.rich_text),
        children: caption.length ? [{ type: 'paragraph', content: caption }, ...(children ?? [])] : children }
    }
    case 'equation': return { type: 'listvaFormula', props, content: text(value.expression) || plain(value.rich_text), children }
    case 'callout': return { type: 'listvaCallout', props: { ...props, icon: text(buildinObject(value.icon).emoji) || '💡' },
      children: [{ type: 'paragraph', content }, ...(children ?? [])] }
    case 'column': return { type: 'listvaColumn', children }
    case 'column_list': {
      const max = Math.max(1, ...widths)
      const weights = widths.map(weight => Math.max(.01, 20 * (weight / max)))
      return { type: 'listvaColumns', props: { widths: weights.length && !weights.every(w => w === weights[0]) ? JSON.stringify(weights) : '' }, children }
    }
    case 'link_to_page':
    case 'link_page': {
      const page = buildinId(value.page_id ?? value.pageId ?? value.id)
      const db = buildinId(value.database_id ?? value.databaseId)
      const anchor = buildinId(value.block_id ?? value.blockId)
      const href = buildinUrl(value.url) ?? (page ? 'https://buildin.ai/docs/' + page + (anchor ? '#' + anchor : '') : db ? 'https://buildin.ai/database/' + db : sourceUrl)
      return { type: 'paragraph', content: [link(href, plain(value.title) || 'Страница Buildin')], children }
    }
    case 'image': case 'file': case 'video': case 'audio': case 'pdf': {
      const external = buildinObject(value.external).url
      const legacy = value.type === 'file' ? undefined : value.url
      const url = buildinUrl(external) ?? buildinUrl(legacy)
      const name = text(value.name) || 'Вложение Buildin'
      const caption = plain(value.caption)
      if (url) return { type: type === 'pdf' ? 'file' : type, props: { url, name, caption } }
      const linkOnly = plainWebLink(external) ?? plainWebLink(legacy)
      if (!linkOnly) note('Файлы без постоянного адреса оставлены ссылками на исходную страницу Buildin.')
      return { type: 'paragraph', content: [link(linkOnly ?? sourceUrl, caption || name)] }
    }
    case 'bookmark': case 'embed': {
      const url = buildinUrl(value.url)
      const title = plain(value.title) || plain(value.caption)
      if (!url) return { type: 'paragraph', content: [link(plainWebLink(value.url) ?? sourceUrl, title || 'Вставка Buildin')] }
      if (type === 'embed') {
        if (providerVideo(url)) return { type: 'video', props: { url, name: title } }
        const service = (Object.keys(liveServices) as LiveService[]).find(key => liveServiceLink(key, url))
        if (service) return { type: 'listvaLiveEmbed', props: { service, url, name: title } }
        note('Вставки неподдерживаемых сервисов перенесены в виде закладок.')
      }
      return { type: 'listvaBookmark', props: { url, title, description: plain(value.description), image: buildinUrl(value.image) } }
    }
    case 'folder':
    case 'template':
      return { type: 'toggleListItem', props, content: content.length ? content : plain(value.title) || text(value.name) || (type === 'folder' ? 'Папка Buildin' : 'Шаблон Buildin'), children }
    case 'synced_block':
      if (syncId && children?.length) return { type: 'listvaSynced', props: { syncId }, children }
      note('Содержимое некоторых синхро-блоков Buildin было недоступно.')
      return { type: 'listvaCallout', props: { icon: '🔗' },
        children: children?.length ? children : [{ type: 'paragraph', content: [link(sourceUrl, 'Синхро-блок Buildin')] }] }
    case 'mind_map':
    case 'child_mind_map': {
      const truncated = (): NoteBlock => {
        note('Часть слишком глубокой интеллект-карты не помещается в редактор. Сохранена ссылка на источник Buildin.')
        const id = type === 'child_mind_map' ? buildinId(value.mind_map_id ?? value.page_id ?? value.id) : undefined
        return { type: 'paragraph', content: [link(id ? 'https://buildin.ai/docs/' + id : sourceUrl, 'Продолжение в Buildin (ссылка в режиме «Список»)')] }
      }
      const limit = 100 - depth
      const tree = mapTree(value.root, truncated, limit)
      const nodes = list(value.nodes).map(node => mapTree(node, truncated, limit)).filter((node): node is NoteBlock => !!node)
      if (tree?.type === 'paragraph') return { type: 'listvaMindMap', content: tree.content, children: tree.children }
      const label = buildinInline(value.title)
      if (Array.isArray(value.nodes) || children?.length) return { type: 'listvaMindMap', content: label.length ? label : 'Интеллект-карта', children: nodes.length ? nodes : children }
      note('Интеллект-карты, для которых Buildin не передал дерево, оставлены ссылками на источник.')
      const id = buildinId(value.mind_map_id ?? value.page_id ?? value.id)
      return { type: 'paragraph', content: [link(buildinUrl(value.url) ?? (id ? 'https://buildin.ai/docs/' + id : sourceUrl), plain(value.title) || 'Интеллект-карта Buildin')] }
    }
  }
  const heading = /^heading_([1-4])$/.exec(type)
  if (heading) return { type: 'heading', props: { ...props, level: Number(heading[1]) as 1 | 2 | 3 | 4,
    isToggleable: value.is_toggleable === true || value.is_toggle === true }, content, children }
  note('Нет точного соответствия блоков Buildin: ' + type + '.')
  return { type: 'paragraph', content: content.length ? content : [link(sourceUrl, plain(value.title) || 'Блок Buildin: ' + type)], children }
}

export function buildinTable(value: Dict, rows: Dict[]): NoteBlock | undefined {
  const seen = new Set<string>()
  const rawRows = rows.flatMap(row => {
    if (row.type !== 'table_row' || isBuildinDiscarded(row)) return []
    const id = buildinId(row.id) ?? text(row.id).toLowerCase()
    const cells = list(buildinObject(row.table_row).cells)
    if (!cells.length || (id && seen.has(id))) return []
    if (id) seen.add(id)
    return [cells]
  })
  const width = Math.min(256, rawRows.reduce((max, row) => Math.max(max, row.length), Number(value.table_width) || 0))
  if (!rawRows.length || width <= 0) return
  return { type: 'table', content: { type: 'tableContent',
    headerRows: value.has_column_header === true ? 1 : undefined,
    headerCols: value.has_row_header === true ? 1 : undefined,
    rows: rawRows.map(row => ({ cells: Array.from({ length: width }, (_, index) => {
      const raw = buildinObject(row[index])
      return { type: 'tableCell' as const, props: colors(raw), content: buildinInline(raw.rich_text ?? row[index]) }
    }) })) } }
}
