import { dateCellText, titleOf, type Database, type Page } from './model'
import { computedKinds, fieldDisplayValue, formattedNumber } from './fieldValues'

type BlockPath = number[]
type Passage = { text: string; normalized: string; block?: BlockPath }
export type SearchMode = 'all' | 'titles' | 'records'
export type SearchHit = {
  page: Page
  snippet?: { before: string; match: string; after: string }
  block?: BlockPath
  databases?: string[]
  rank: number
}

export const normalizeSearch = (text: string) => text.normalize('NFC').toLocaleLowerCase('ru').replaceAll('ё', 'е')
const segmenter = typeof Intl.Segmenter === 'function' ? new Intl.Segmenter('ru', { granularity: 'grapheme' }) : undefined
const passage = (text: string, block?: BlockPath): Passage => {
  const clean = text.replace(/\s+/gu, ' ').trim()
  return { text: clean, normalized: normalizeSearch(clean), block }
}
function originalSpan(part: Passage, start: number, length: number) {
  if (part.text.length === part.normalized.length && part.text.normalize('NFC') === part.text) return [start, start + length] as const
  const segments = segmenter ? segmenter.segment(part.text)
    : part.text.match(/\P{Mark}\p{Mark}*|\p{Mark}+/gu) ?? []
  let original = 0, normalized = 0
  let first = 0
  for (const segment of segments) {
    const char = typeof segment === 'string' ? segment : segment.segment
    const next = normalized + normalizeSearch(char).length
    if (normalized <= start && start < next) first = original
    original += char.length
    if (next >= start + length) return [first, original] as const
    normalized = next
  }
  return [first, original] as const
}
function splitsSurrogate(text: string, index: number) {
  const high = text.charCodeAt(index - 1), low = text.charCodeAt(index)
  return high >= 0xd800 && high <= 0xdbff && low >= 0xdc00 && low <= 0xdfff
}
const blockCache = new WeakMap<Page['blocks'], Passage[]>()

function contentText(content: unknown): string {
  if (typeof content === 'string') return content
  if (Array.isArray(content)) return content.map(contentText).join('')
  if (content && typeof content === 'object') {
    if ('text' in content) return contentText(content.text)
    if ('type' in content && content.type === 'listvaInlineEmoji' && 'props' in content) {
      return contentText((content.props as { emoji?: string } | undefined)?.emoji)
    }
    if ('content' in content) return contentText(content.content)
    if ('rows' in content && Array.isArray(content.rows)) {
      return content.rows.map(row => Array.isArray(row?.cells) ? row.cells.map(contentText).join(' ') : '').join(' ')
    }
  }
  return ''
}

function passagesFor(blocks: Page['blocks']): Passage[] {
  const cached = blockCache.get(blocks)
  if (cached) return cached
  const result: Passage[] = []
  function visit(items: Page['blocks'], parent: BlockPath) {
    items.forEach((block, index) => {
      const path = [...parent, index]
      const text = contentText(block.content)
      const props = block.props
      const bookmark = block.type === 'listvaBookmark' ? [block.props?.title, block.props?.description, block.props?.url].filter(Boolean).join(' ') : ''
      const emoji = block.type === 'listvaEmoji' ? block.props?.emoji : undefined
      const value = [text, bookmark, emoji, props && 'name' in props ? props.name : '', props && 'caption' in props ? props.caption : '',
        props && 'label' in props ? props.label : ''].filter(Boolean).join(' ')
      if (value) result.push(passage(value, path))
      if (block.children?.length) visit(block.children, path)
    })
  }
  visit(blocks, [])
  blockCache.set(blocks, result)
  return result
}

type RecordIndex = Map<string, { databases: Set<string>; passages: Passage[] }>
type RecordCache = { hiddenPageIds?: ReadonlySet<string>; index: RecordIndex }
const indexes = new WeakMap<Database[], WeakMap<Page[], RecordCache>>()
const titleIndexes = new WeakMap<Database[], WeakMap<Page[], RecordCache>>()

function recordsFor(pages: Page[], databases: Database[], includeProperties: boolean, hiddenPageIds?: ReadonlySet<string>) {
  const index = includeProperties ? indexes : titleIndexes
  let byPages = index.get(databases)
  if (!byPages) index.set(databases, byPages = new WeakMap())
  const cached = byPages.get(pages)
  if (cached && cached.hiddenPageIds === hiddenPageIds) return cached.index
  const byPage = new Map(pages.map(page => [page.id, page]))
  const records = new Map<string, { databases: Set<string>; passages: Passage[] }>()
  for (const database of databases) {
    for (const row of database.rows) {
      const page = byPage.get(row.pageId)
      if (!page) continue
      let record = records.get(row.pageId)
      if (!record) records.set(row.pageId, record = { databases: new Set(), passages: [] })
      record.databases.add(database.name)
      if (!includeProperties) continue
      const context = { row, page, fields: database.fields, databases, pages: byPage, hiddenPageIds, scope: '' }
      for (const field of database.fields) {
        const cell = field.kind === 'relation' || field.kind === 'files' || computedKinds.has(field.kind)
          ? fieldDisplayValue(field, context) : row.cells[field.id]
        if (cell == null || cell === '' || Array.isArray(cell) && !cell.length) continue
        const text = Array.isArray(cell) ? cell.join(', ') : cell === true ? 'Да' : cell === false ? 'Нет' : cell
        const displayed = field.kind === 'date' ? dateCellText(cell, field.showTime, field.dateFormat)
          : field.kind === 'number' ? formattedNumber(cell, field) : ''
        if (displayed && displayed !== String(text)) record.passages.push(passage(field.name + ' · ' + displayed))
        record.passages.push(passage(field.name + ' · ' + text))
      }
    }
  }
  byPages.set(pages, { index: records, hiddenPageIds })
  return records
}

export function searchWorkspace(pages: Page[], databases: Database[], query: string, mode: SearchMode = 'all', hiddenPageIds?: ReadonlySet<string>): SearchHit[] {
  const phrase = normalizeSearch(query.trim().replace(/\s+/gu, ' '))
  if (!phrase) return []
  const terms = [...new Set(phrase.split(' '))]
  const records = recordsFor(pages, databases, mode !== 'titles', hiddenPageIds)
  const results: SearchHit[] = []
  for (const page of pages) {
    const title = normalizeSearch(titleOf(page))
    const record = records.get(page.id)
    if (mode === 'records' && !record) continue
    const titleMatch = terms.every(term => title.includes(term))
    const body = mode === 'titles' ? [] : passagesFor(page.blocks)
    const properties = mode === 'titles' ? [] : record?.passages ?? []
    if (!titleMatch && !terms.every(term => title.includes(term)
      || properties.some(part => part.normalized.includes(term))
      || body.some(part => part.normalized.includes(term)))) continue

    let best: Passage | undefined
    let bestScore = 0
    for (const part of [...body, ...properties]) {
      const score = part.normalized.includes(phrase) ? terms.length + 1 : terms.filter(term => part.normalized.includes(term)).length
      if (score > bestScore) { best = part; bestScore = score }
    }
    const rank = title === phrase ? 0 : title.startsWith(phrase) ? 1 : title.includes(phrase) ? 2 : titleMatch ? 3 : bestScore > terms.length ? 4 : 5
    const hit: SearchHit = { page, rank, databases: record && [...record.databases].filter(Boolean) }
    if (best) {
      const match = best.normalized.includes(phrase) ? phrase : terms.find(term => best?.normalized.includes(term))!
      const [index, stop] = originalSpan(best, best.normalized.indexOf(match), match.length)
      let start = Math.max(0, index - 30)
      let end = Math.min(best.text.length, stop + 55)
      if (splitsSurrogate(best.text, start)) start--
      if (splitsSurrogate(best.text, end)) end++
      hit.block = rank < 4 ? undefined : best.block
      hit.snippet = {
        before: (start ? '…' : '') + best.text.slice(start, index),
        match: best.text.slice(index, stop),
        after: best.text.slice(stop, end) + (end < best.text.length ? '…' : ''),
      }
    }
    results.push(hit)
  }
  return results.sort((left, right) => left.rank - right.rank)
}

export function searchBreadcrumb(page: Page, pages: ReadonlyMap<string, Page>, databases: string[] = []) {
  const seen = new Set([page.id])
  const parents: string[] = []
  let id = page.parentId
  while (id && !seen.has(id)) {
    const parent = pages.get(id)
    if (!parent) break
    parents.unshift(titleOf(parent))
    seen.add(id)
    id = parent.parentId
  }
  return [...parents, ...databases].join(' / ')
}
