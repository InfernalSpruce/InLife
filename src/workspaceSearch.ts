import { titleOf, type Database, type Page } from './model'
import { fieldDisplayValue } from './fieldValues'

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

export const normalizeSearch = (text: string) => text.toLocaleLowerCase('ru').replaceAll('ё', 'е')
const passage = (text: string, block?: BlockPath): Passage => {
  const clean = text.replace(/\s+/gu, ' ').trim()
  return { text: clean, normalized: normalizeSearch(clean), block }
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
const indexes = new WeakMap<Database[], WeakMap<Page[], RecordIndex>>()

function recordsFor(pages: Page[], databases: Database[]) {
  let byPages = indexes.get(databases)
  if (!byPages) indexes.set(databases, byPages = new WeakMap())
  const cached = byPages.get(pages)
  if (cached) return cached
  const byPage = new Map(pages.map(page => [page.id, page]))
  const records = new Map<string, { databases: Set<string>; passages: Passage[] }>()
  for (const database of databases) {
    for (const row of database.rows) {
      const page = byPage.get(row.pageId)
      if (!page) continue
      let record = records.get(row.pageId)
      if (!record) records.set(row.pageId, record = { databases: new Set(), passages: [] })
      record.databases.add(database.name)
      const context = { row, page, fields: database.fields, databases, pages: byPage, scope: '' }
      for (const field of database.fields) {
        const cell = field.kind === 'relation' || field.kind === 'files'
          ? fieldDisplayValue(field, context) : row.cells[field.id]
        if (typeof cell === 'boolean' || cell == null || cell === '' || Array.isArray(cell) && !cell.length) continue
        record.passages.push(passage(field.name + ' · ' + (Array.isArray(cell) ? cell.join(', ') : cell)))
      }
    }
  }
  byPages.set(pages, records)
  return records
}

export function searchWorkspace(pages: Page[], databases: Database[], query: string, mode: SearchMode = 'all'): SearchHit[] {
  const phrase = normalizeSearch(query.trim().replace(/\s+/gu, ' '))
  if (!phrase) return []
  const terms = [...new Set(phrase.split(' '))]
  const records = recordsFor(pages, databases)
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
      const index = best.normalized.indexOf(match)
      const start = Math.max(0, index - 30)
      const end = Math.min(best.text.length, index + match.length + 55)
      hit.block = rank < 4 ? undefined : best.block
      hit.snippet = {
        before: (start ? '…' : '') + best.text.slice(start, index),
        match: best.text.slice(index, index + match.length),
        after: best.text.slice(index + match.length, end) + (end < best.text.length ? '…' : ''),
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
