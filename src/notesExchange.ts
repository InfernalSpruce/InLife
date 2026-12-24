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
const mediaTypes: Record<string, string> = {
  ...images, pdf: 'application/pdf', txt: 'text/plain', zip: 'application/zip',
  md: 'text/markdown', markdown: 'text/markdown', csv: 'text/csv',
  mp3: 'audio/mpeg', wav: 'audio/wav', mp4: 'video/mp4', webm: 'video/webm',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
}
const extension = (path: string) => path.split('.').at(-1)?.toLowerCase() ?? ''
const leaf = (path: string) => path.split('/').at(-1) ?? path
const parent = (path: string) => path.slice(0, path.lastIndexOf('/') + 1)
const stem = (path: string) => leaf(path).replace(/\.[^.]+$/, '')
const packedPath = (path: string) => /(?:^|\/)Вложения\//i.test(path)
const attachmentName = (path: string) => packedPath(path) ? leaf(path).replace(/^\d+\s+—\s+/, '') : leaf(path)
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

function csvText(bytes: Uint8Array) {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le', { fatal: true }).decode(bytes)
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be', { fatal: true }).decode(bytes)
  try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes) }
  catch { return new TextDecoder('windows-1251').decode(bytes) }
}

function csvNumberCanRoundTrip(value: string) {
  if (!/^-?(?:0|[1-9]\d*)(?:[.,]\d+)?$/.test(value)) return false
  const plain = value.replace(',', '.').replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '')
  const numeric = Number(plain)
  return String(numeric) === plain && (!Number.isInteger(numeric) || Number.isSafeInteger(numeric))
}

export function parseCsv(contents: string) {
  const clean = contents.replace(/^\uFEFF/, '').replace(/^(?: *(?:\r\n|\r|\n))+/, '')
  const excelSeparator = /^sep=([,;\t])(?:\r\n|\r|\n)/i.exec(clean)
  const input = excelSeparator ? clean.slice(excelSeparator[0].length) : clean
  const separator = excelSeparator?.[1] ?? csvDelimiter(input)
  const rows: string[][] = []
  let row: string[] = []
  let value = ''
  let quoted = false
  let afterQuote = false
  let explicitCell = false
  function endRow() {
    row.push(value)
    if (explicitCell || row.some(Boolean)) rows.push(row)
    row = []
    value = ''
    explicitCell = false
    afterQuote = false
  }
  for (let index = 0; index < input.length; index++) {
    const char = input[index]
    if (quoted) {
      if (char !== '"') value += char
      else if (input[index + 1] === '"') { value += '"'; index++ }
      else { quoted = false; afterQuote = true }
    } else if (char === separator) { row.push(value); value = ''; explicitCell = true; afterQuote = false }
    else if (char === '\n' || char === '\r') {
      endRow()
      if (char === '\r' && input[index + 1] === '\n') index++
    } else if (afterQuote) {
      if (char !== ' ' && char !== '\t') throw new Error('В CSV есть лишние символы после закрывающей кавычки.')
    } else if (char === '"' && !value) { quoted = true; explicitCell = true }
    else value += char
  }
  if (quoted) throw new Error('В CSV есть незакрытая кавычка.')
  if (explicitCell || value || row.length) endRow()
  return rows
}

function readCsv(contents: string) {
  const [headers, ...records] = parseCsv(contents)
  if (!headers?.length) throw new Error('В CSV нет заголовков.')
  const width = records.reduce((max, row) => Math.max(max, row.length), headers.length)
  if (width > 250 || records.length > 20_000) throw new Error('В таблице поддерживается до 250 столбцов и 20 000 записей.')
  return { headers, records, width }
}

async function unpack(input: File[]) {
  const entries = new Map<string, Uint8Array>()
  function add(path: string, bytes: Uint8Array) {
    const existing = entries.get(path)
    if (existing) {
      if (existing.length !== bytes.length || !existing.every((byte, index) => byte === bytes[index])) {
        throw new Error('В импорте есть разные файлы с одним путём: ' + path + '. Переименуйте один из них или разместите файлы в разных папках.')
      }
      return
    }
    entries.set(path, bytes)
  }
  let limit = 0
  let count = 0
  for (const file of input) {
    if (file.size > 100 * MiB) throw new Error('Максимальный размер архива — 100 МБ.')
    const bytes = new Uint8Array(await file.arrayBuffer())
    if (file.name.toLowerCase().endsWith('.zip')) {
      let oversized = false
      let duplicate: string | undefined
      const paths = new Set<string>()
      const result = await new Promise<Record<string, Uint8Array>>((resolve, reject) => {
        unzip(bytes, { filter: item => {
          const path = safePath(item.name)
          if (item.name.endsWith('/') || !path) return false
          if (paths.has(path)) { duplicate ??= path; return false }
          paths.add(path)
          limit += item.originalSize
          count++
          if (item.originalSize > 20 * MiB) oversized = true
          return count <= 4000 && limit <= 200 * MiB && !oversized
        } }, (error, files) => error ? reject(error) : resolve(files))
      })
      if (oversized) throw new Error('В архиве есть файл больше 20 МБ.')
      if (duplicate) throw new Error('В архиве есть дубликат пути: ' + duplicate + '.')
      for (const [path, data] of Object.entries(result)) add(safePath(path)!, data)
    } else {
      limit += file.size
      count++
      if (file.size <= 20 * MiB) add(safePath(file.name) ?? file.name, bytes)
      else throw new Error('Отдельный файл не может быть больше 20 МБ.')
    }
    if (count > 4000 || limit > 200 * MiB) throw new Error('Слишком много файлов или слишком большой архив после распаковки.')
  }
  return entries
}

export async function importNotes(input: File[], scope: string) {
  const entries = await unpack(input)
  const source = [...entries].filter(([path]) => doc.test(path) && !(packedPath(path) && /^\d+\s+—\s+/.test(leaf(path))))
  if (!source.length) throw new Error('Выберите файл .md, .csv или ZIP с такими файлами.')
  if (source.length > 200) throw new Error('За один импорт поддерживается до 200 документов.')
  // Validate one CSV at a time before any attachment can be uploaded.
  for (const [path, bytes] of source) {
    const isCsv = /\.csv$/i.test(path)
    if (bytes.length > (isCsv ? 10 : 2) * MiB) throw new Error('Слишком большой текстовый документ: ' + leaf(path))
    if (isCsv) {
      try { readCsv(csvText(bytes)) }
      catch (error) {
        if (error instanceof Error) throw new Error(leaf(path) + ': ' + error.message)
        throw error
      }
    }
  }
  const model: Workspace = { schema: 1, pages: [], databases: [] }
  const pages = new Map(source.map(([path]) => [path, createPage(null, stem(path))]))
  const markdownParents = new Map<string, string>()
  for (const [path, page] of pages) if (/\.(md|markdown)$/i.test(path)) {
    const key = path.replace(/\.(md|markdown)$/i, '')
    if (!markdownParents.has(key) || path.endsWith('.md')) markdownParents.set(key, page.id)
  }
  const uploads = new Map<string, Promise<string>>()
  const missing = new Set<string>()
  const createMarkdownEditor = () => BlockNoteEditor.create({ schema: editorSchema })
  let editor: ReturnType<typeof createMarkdownEditor> | undefined
  function relative(from: string, value: string) {
    try { return safePath(parent(from) + decodeURIComponent(value.trim())) } catch { return undefined }
  }
  async function attachment(from: string, value: string, imageOnly = false) {
    if (/^https?:\/\//i.test(value)) return externalUrl(value)
    const path = relative(from, value)
    const bytes = path && entries.get(path)
    const ext = path ? extension(path) : ''
    if (!path || !bytes || (imageOnly && !Object.hasOwn(images, ext))) { missing.add(value); return undefined }
    const mime = Object.hasOwn(mediaTypes, ext) ? mediaTypes[ext] : 'application/octet-stream'
    if (!uploads.has(path)) uploads.set(path, uploadFile(scope, new File([new Uint8Array(bytes)], attachmentName(path), { type: mime })))
    return uploads.get(path)
  }
  type Inline = Extract<NoteBlock['content'], unknown[]>
  function markdownInline(parts: Inline, path: string) {
    return parts.flatMap<Inline[number]>(part => {
      if (typeof part !== 'object' || part === null || part.type !== 'link') return [part]
      const href = externalUrl(part.href)
      if (href) return [{ ...part, href }]
      const source = part.href.split(/[?#]/, 1)[0]
      const local = source && relative(path, source)
      const page = local ? pages.get(local) : undefined
      return page ? [{ type: 'listvaPageLink', props: { pageId: page.id, keepInline: false, blockId: '' }, content: part.content }] : part.content
    })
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
      const raw = block.content
      const only = block.type === 'paragraph' && Array.isArray(raw) && raw.length === 1 ? raw[0] : undefined
      if (only && typeof only === 'object' && only.type === 'link') {
        const source = only.href.split(/[?#]/, 1)[0]
        const local = source && relative(path, source)
        if (local && entries.has(local) && !pages.has(local) && (packedPath(local) || Object.hasOwn(mediaTypes, extension(local)))) {
          const url = await attachment(path, source)
          if (url) {
            const { content: _content, props: _props, ...rest } = block
            const label = (typeof only.content === 'string' ? only.content : only.content.map(part => part.text).join('')).trim()
            result.push({ ...rest, type: 'file', props: { url, name: label || attachmentName(local) } })
            continue
          }
        }
      }
      if (Array.isArray(raw)) block.content = markdownInline(raw, path)
      else if (raw && typeof raw === 'object' && raw.type === 'tableContent') {
        block.content = { ...raw, rows: raw.rows.map(row => ({ ...row, cells: row.cells.map(cell => {
          if (typeof cell === 'object' && !Array.isArray(cell)) {
            return { ...cell, content: markdownInline(Array.isArray(cell.content) ? cell.content : cell.content ? [cell.content] : [], path) }
          }
          return { type: 'tableCell', content: markdownInline(Array.isArray(cell) ? cell : [cell], path) }
        }) })) }
      }
      result.push(block)
    }
    return result
  }
  for (const [path, bytes] of source) {
    const page = pages.get(path)!
    const directory = parent(path).slice(0, -1)
    page.parentId = markdownParents.get(directory) ?? null
    const isCsv = /\.csv$/i.test(path)
    const text = isCsv ? csvText(bytes) : strFromU8(bytes).replace(/^\uFEFF/, '')
    if (!isCsv) {
      const blocks = await markdownBlocks((editor ??= createMarkdownEditor()).tryParseMarkdownToBlocks(text), path)
      const first = blocks[0]
      if (first?.type === 'heading' && first.props?.level === 1 && Array.isArray(first.content)) {
        const title = first.content.map(part => typeof part === 'string' ? part : 'text' in part ? part.text
          : 'content' in part && Array.isArray(part.content) ? part.content.map(item => item.text).join('') : '').join('').trim()
        if (title) {
          page.title = title
          const plain = first.content.every(part => typeof part === 'string' || part.type === 'text' && !Object.keys(part.styles).length)
          if (plain && !first.children?.length) blocks.shift()
        }
      }
      page.blocks = blocks.length ? blocks : [{ type: 'paragraph' }]
    } else {
      const { headers, records, width } = readCsv(text)
      const fields: Field[] = []
      const numbered = /^(?:число|сумма|цена|стоимость|количество|number|amount|price|quantity|total)$/i
      const refs = (value: string) => value.split(/\r?\n/).map(x => x.trim()).filter(Boolean)
      function fileCell(path: string, value: string) {
        const values = refs(value)
        return values.length > 0 && values.every(value => {
          const key = relative(path, value)
          const url = externalUrl(value)
          const urlPath = url && /^https?:/.test(url) ? new URL(url).pathname : undefined
          return !!(key && entries.has(key) && (packedPath(key) || Object.hasOwn(mediaTypes, extension(key))) ||
            urlPath && Object.hasOwn(images, extension(urlPath)))
        })
      }
      for (let column = 1; column < width; column++) {
        const name = headers[column]?.trim() || 'Столбец ' + (column + 1)
        const values = records.map(row => row[column]?.trim()).filter(Boolean)
        const kind = values.length && values.every(value => fileCell(path, value)) ? 'files'
          : values.length && numbered.test(name) && values.every(csvNumberCanRoundTrip) ? 'number' : 'text'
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
              const address = await attachment(path, ref)
              if (address) files.push(JSON.stringify({ source: address, name: attachmentName(relative(path, ref) ?? ref) }))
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

export function appendImportedNotes(current: Workspace, incoming: Workspace): Workspace {
  const pageIds = new Set(current.pages.map(page => page.id))
  const databaseIds = new Set(current.databases.map(database => database.id))
  const pages = incoming.pages.filter(page => !pageIds.has(page.id))
  const databases = incoming.databases.filter(database => !databaseIds.has(database.id))
  return pages.length || databases.length
    ? { ...current, pages: [...current.pages, ...pages], databases: [...current.databases, ...databases] }
    : current
}
