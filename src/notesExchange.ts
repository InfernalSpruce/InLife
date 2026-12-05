import { strFromU8, unzip } from 'fflate'
import { BlockNoteEditor } from '@blocknote/core'
import { editorSchema, type NoteBlock } from './editorSchema'
import { createPage, DEFAULT_TABLE_VIEW, type Cell, type Database, type Field, type Workspace } from './model'
import { uploadFile } from './storage'

const MiB = 1024 * 1024
const doc = /\.(md|markdown|csv)$/i
const images: Record<string, string> = {
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp',
  gif: 'image/gif', avif: 'image/avif', svg: 'image/svg+xml', bmp: 'image/bmp',
}
const extension = (path: string) => path.split('.').at(-1)?.toLowerCase() ?? ''
const leaf = (path: string) => path.split('/').at(-1) ?? path
const parent = (path: string) => path.slice(0, path.lastIndexOf('/') + 1)
const stem = (path: string) => leaf(path).replace(/\.[^.]+$/, '')
function safePath(value: string) {
  const clean = value.replaceAll('\\', '/')
  const parts: string[] = []
  if (clean.startsWith('/') || /^[a-z]+:/i.test(clean)) return
  for (const part of clean.split('/')) {
    if (!part || part === '.') continue
    if (part === '..') { if (!parts.length) return; parts.pop() }
    else if (!/[\p{Cc}:]/u.test(part)) parts.push(part)
    else return
  }
  return parts.join('/')
}

function externalUrl(source: string) {
  try {
    const url = new URL(source.trim())
    return /^(https?:|mailto:|tel:)$/.test(url.protocol) && !url.username && !url.password ? url.href : undefined
  } catch { return undefined }
}

function csvDelimiter(text: string) {
  const frequencies = [0, 0, 0]
  const delimiters = [',', ';', '\t']
  let quotes = false
  for (const char of text) {
    if (char === '"') quotes = !quotes
    else if (!quotes && (char === '\r' || char === '\n')) break
    else if (!quotes && delimiters.includes(char)) frequencies[delimiters.indexOf(char)]++
  }
  return delimiters[frequencies.indexOf(Math.max(...frequencies))]
}

export function parseCsv(contents: string) {
  const input = contents.replace(/^\uFEFF/, '')
  const separator = csvDelimiter(input)
  const rows: string[][] = []
  let row: string[] = []
  let value = ''
  let quoted = false
  function endRow() {
    row.push(value)
    if (row.some(Boolean)) rows.push(row)
    row = []
    value = ''
  }
  for (let index = 0; index < input.length; index++) {
    const char = input[index]
    if (quoted) {
      if (char !== '"') value += char
      else if (input[index + 1] === '"') { value += '"'; index++ }
      else quoted = false
    } else if (char === '"' && !value) quoted = true
    else if (char === separator) { row.push(value); value = '' }
    else if (char === '\n' || char === '\r') {
      endRow()
      if (char === '\r' && input[index + 1] === '\n') index++
    } else value += char
  }
  if (quoted) throw new Error('В CSV есть незакрытая кавычка.')
  if (value || row.length) endRow()
  return rows
}

async function unpack(input: File[]) {
  const entries = new Map<string, Uint8Array>()
  let limit = 0
  let count = 0
  for (const file of input) {
    if (file.size > 100 * MiB) throw new Error('Максимальный размер архива — 100 МБ.')
    const bytes = new Uint8Array(await file.arrayBuffer())
    if (file.name.toLowerCase().endsWith('.zip')) {
      let oversized = false
      const result = await new Promise<Record<string, Uint8Array>>((resolve, reject) => {
        unzip(bytes, { filter: item => {
          if (item.name.endsWith('/') || !safePath(item.name)) return false
          limit += item.originalSize
          count++
          if (item.originalSize > 20 * MiB) oversized = true
          return count <= 4000 && limit <= 200 * MiB && !oversized
        } }, (error, files) => error ? reject(error) : resolve(files))
      })
      if (oversized) throw new Error('В архиве есть файл больше 20 МБ.')
      for (const [path, data] of Object.entries(result)) entries.set(safePath(path)!, data)
    } else {
      limit += file.size
      count++
      if (file.size <= 20 * MiB) entries.set(safePath(file.name) ?? file.name, bytes)
      else throw new Error('Отдельный файл не может быть больше 20 МБ.')
    }
    if (count > 4000 || limit > 200 * MiB) throw new Error('Слишком много файлов или слишком большой архив после распаковки.')
  }
  return entries
}

export async function importNotes(input: File[], scope: string) {
  const entries = await unpack(input)
  const source = [...entries].filter(([path]) => doc.test(path))
  if (!source.length) throw new Error('Выберите файл .md, .csv или ZIP с такими файлами.')
  if (source.length > 200) throw new Error('За один импорт поддерживается до 200 документов.')
  const model: Workspace = { schema: 1, pages: [], databases: [] }
  const pages = new Map(source.map(([path]) => [path, createPage(null, stem(path).replace(/^\d+\s+—\s+/, ''))]))
  const uploads = new Map<string, Promise<string>>()
  const missing = new Set<string>()
  const editor = BlockNoteEditor.create({ schema: editorSchema })
  function relative(from: string, value: string) {
    try { return safePath(parent(from) + decodeURIComponent(value.trim())) } catch { return undefined }
  }
  async function attachment(from: string, value: string, imageOnly = false) {
    if (/^https?:\/\//i.test(value)) return externalUrl(value)
    const path = relative(from, value)
    const bytes = path && entries.get(path)
    const mime = path && images[extension(path)]
    if (!path || !bytes || (imageOnly && !mime)) { missing.add(value); return undefined }
    if (!uploads.has(path)) uploads.set(path, uploadFile(scope, new File([new Uint8Array(bytes)], leaf(path), { type: mime || 'application/octet-stream' })))
    return uploads.get(path)
  }
  async function markdownBlocks(blocks: NoteBlock[], path: string): Promise<NoteBlock[]> {
    const result: NoteBlock[] = []
    for (const block of blocks) {
      if (block.children?.length) block.children = await markdownBlocks(block.children, path)
      if (block.type === 'image' || block.type === 'file' || block.type === 'video' || block.type === 'audio') {
        const original = block.props?.url
        const url = original && await attachment(path, original, block.type === 'image')
        if (!url) {
          result.push({ type: 'paragraph', content: block.props?.caption || block.props?.name || 'Вложение недоступно' })
          continue
        }
        block.props = { ...block.props, url }
      }
      if (Array.isArray(block.content)) {
        const clean = block.content.flatMap<unknown>(part => {
          if (typeof part !== 'object' || part.type !== 'link') return [part]
          const internal = relative(path, part.href)
          const page = internal ? pages.get(internal) : undefined
          if (page) return [{ type: 'listvaPageLink', props: { pageId: page.id }, content: part.content }]
          const href = externalUrl(part.href)
          return href ? [{ ...part, href }] : part.content
        })
        result.push({ ...block, content: clean } as NoteBlock)
      } else result.push(block)
    }
    return result
  }
  for (const [path, bytes] of source) {
    const page = pages.get(path)!
    const directory = parent(path).slice(0, -1)
    page.parentId = pages.get(directory + '.md')?.id ?? null
    if (bytes.length > (/\.csv$/i.test(path) ? 10 : 2) * MiB) throw new Error('Слишком большой текстовый документ: ' + leaf(path))
    const text = strFromU8(bytes).replace(/^\uFEFF/, '')
    if (!/\.csv$/i.test(path)) {
      const blocks = await markdownBlocks(editor.tryParseMarkdownToBlocks(text), path)
      const first = blocks[0]
      if (first?.type === 'heading' && first.props?.level === 1 && Array.isArray(first.content)) {
        const title = first.content.map(part => typeof part === 'string' ? part : 'text' in part ? part.text : '').join('').trim()
        if (title) { page.title = title; blocks.shift() }
      }
      page.blocks = blocks.length ? blocks : [{ type: 'paragraph' }]
    } else {
      const [headers, ...records] = parseCsv(text)
      if (!headers?.length) throw new Error('В CSV нет заголовков.')
      const width = records.reduce((max, row) => Math.max(max, row.length), headers.length)
      if (width > 250 || records.length > 20_000) throw new Error('В таблице поддерживается до 250 столбцов и 20 000 записей.')
      const fields: Field[] = []
      const numbered = /^(?:число|сумма|цена|стоимость|количество|number|amount|price|quantity|total)$/i
      const refs = (value: string) => value.split(/\r?\n/).map(x => x.trim()).filter(Boolean)
      function imageCell(path: string, value: string) {
        const values = refs(value)
        return values.length > 0 && values.every(value => {
          const key = relative(path, value)
          const url = externalUrl(value)
          const urlPath = url && /^https?:/.test(url) ? new URL(url).pathname : undefined
          return !!(key && entries.has(key) && images[extension(key)] || urlPath && images[extension(urlPath)])
        })
      }
      for (let column = 1; column < width; column++) {
        const name = headers[column]?.trim() || 'Столбец ' + (column + 1)
        const values = records.map(row => row[column]?.trim()).filter(Boolean)
        const kind = values.length && values.every(value => imageCell(path, value)) ? 'files'
          : values.length && numbered.test(name) && values.every(value => /^-?\d+(?:[.,]\d+)?$/.test(value)) ? 'number' : 'text'
        fields.push({ id: crypto.randomUUID(), name, kind })
      }
      const database: Database = { id: crypto.randomUUID(), name: page.title, titleFieldName: headers[0].trim() || 'Название',
        fields, rows: [], views: [DEFAULT_TABLE_VIEW] }
      for (const values of records) {
        const entry = createPage(null, values[0])
        const cells: Record<string, Cell> = {}
        for (const [index, field] of fields.entries()) {
          const value = values[index + 1]
          if (!value) continue
          if (field.kind === 'files') {
            const files: string[] = []
            for (const ref of refs(value)) {
              const address = await attachment(path, ref, true)
              if (address) files.push(JSON.stringify({ source: address, name: leaf(ref) }))
            }
            cells[field.id] = files
          } else cells[field.id] = field.kind === 'number' ? Number(value.replace(',', '.')) : value
        }
        database.rows.push({ id: crypto.randomUUID(), pageId: entry.id, cells })
        model.pages.push(entry)
      }
      model.databases.push(database)
      page.databaseIds.push(database.id)
      page.blocks = [{ type: 'listvaDatabase', props: { databaseId: database.id } }]
    }
    model.pages.push(page)
  }
  return { model, first: pages.values().next().value!.id, missing: missing.size }
}
