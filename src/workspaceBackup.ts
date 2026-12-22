import { decodeFile } from './fieldValues'
import { strFromU8, strToU8, Zip, ZipPassThrough } from 'fflate'
import type { Workspace } from './model'
import { ATTACHMENT_PREFIX, attachmentParts, saveRestoredCopy } from './storage'
import { editorSchema } from './editorSchema'
import { hasPageParentCycle, hasRecordParentCycle } from './pageHierarchy'
import { exportName } from './exportNames'
import { validStoredBlocks, validStoredCells, validStoredRecordTemplates } from './storedBlocks'
import { storedStringList, validStoredLinkedViews, validStoredViews } from './storedViews'

type Entry = { reference: string; path: string; mime: string; size: number }
type Manifest = { version: 1; createdAt: string; pages: number; databases: number; records: number; attachments: Entry[] }
const MANIFEST = 'manifest.json'
const ZIP_LIMIT = 0xff000000
const MANIFEST_LIMIT = 32 * 1024 * 1024
const DOCUMENT_LIMIT = 128 * 1024 * 1024
const documentTooLarge = 'Документ в архиве превышает 128 МБ. Уменьшите объём пространства перед созданием копии.'

function references(workspace: Workspace) {
  const found = new Map<string, string>()
  function visit(value: unknown) {
    if (!value || typeof value !== 'object') return
    for (const [key, child] of Object.entries(value)) {
      if (typeof child === 'string' && ['url', 'icon', 'cover', 'titleIcon'].includes(key)) {
        const reference = child.startsWith('image:') ? child.slice(6) : child
        if (/^listva-(file|chunks):/.test(reference)) {
          const object = value as { name?: unknown }
          const name = typeof object.name === 'string' ? object.name : ''
          if (name || !found.has(reference)) found.set(reference, name)
        }
      } else if (typeof child === 'object') visit(child)
    }
  }
  visit(workspace)
  for (const db of workspace.databases) for (const field of db.fields) if (field.kind === 'files') {
    for (const row of [...db.rows, ...db.templates ?? []]) {
      const cell = row.cells[field.id]
      const files = Array.isArray(cell) ? cell : typeof cell === 'string' ? [cell] : []
      for (const entry of files) {
        const { name, source } = decodeFile(entry)
        if (/^listva-(file|chunks):/.test(source)) found.set(source, name)
      }
    }
  }
  return found
}

function verifyHierarchy(workspace: Workspace) {
  if (hasPageParentCycle(workspace.pages)) throw new Error('В резервной копии циклическая вложенность страниц.')
}

function safeName(name: string) {
  return exportName(name, 120, 'file', true)
}

export async function exportBackup(workspace: Workspace, scope: string, destination: WritableStreamDefaultWriter<Uint8Array<ArrayBuffer>>,
  progress: (done: number, total: number) => void, signal: AbortSignal) {
  const queue: Uint8Array<ArrayBuffer>[] = []
  let size = 0
  let entries = 0
  const zip = new Zip((error, bytes) => {
    if (error) throw error
    size += bytes.length
    if (size >= ZIP_LIMIT) throw new Error('Архив превышает лимит формата ZIP для этой версии.')
    queue.push(bytes as Uint8Array<ArrayBuffer>)
  })
  async function flush() {
    signal.throwIfAborted()
    for (const bytes of queue.splice(0)) {
      await destination.write(bytes)
      signal.throwIfAborted()
    }
  }
  function entry(name: string) {
    if (++entries >= 65535) throw new Error('В архиве слишком много файлов.')
    const file = new ZipPassThrough(name)
    zip.add(file)
    return file
  }
  async function json(name: string, value: unknown) {
    signal.throwIfAborted()
    const bytes = strToU8(JSON.stringify(value))
    if (name === MANIFEST && bytes.length > MANIFEST_LIMIT) throw new Error('Описание архива превышает 32 МБ.')
    if (name === 'workspace.json' && bytes.length > DOCUMENT_LIMIT) throw new Error(documentTooLarge)
    entry(name).push(bytes, true)
    await flush()
  }
  try {
    signal.throwIfAborted()
    verifyDocument(workspace)
    const refs = references(workspace)
    const manifest: Manifest = {
      version: 1, createdAt: new Date().toISOString(), pages: workspace.pages.length, databases: workspace.databases.length,
      records: workspace.databases.reduce((total, database) => total + database.rows.length, 0), attachments: [],
    }
    await json('workspace.json', workspace)
    let done = 0
    progress(done, refs.size)
    for (const [reference, name] of refs) {
      signal.throwIfAborted()
      const { mime, count, read } = attachmentParts(scope, reference)
      const metadata: Entry = { reference, path: 'attachments/' + String(done + 1) + '/' + safeName(name), mime, size: 0 }
      const file = entry(metadata.path)
      for (let index = 0; index < count; index++) {
        signal.throwIfAborted()
        const blob = await read(index, signal)
        if (!metadata.mime && blob.type) metadata.mime = blob.type
        metadata.size += blob.size
        for await (const bytes of blob.stream()) {
          file.push(bytes)
          await flush()
        }
      }
      file.push(new Uint8Array(), true)
      await flush()
      manifest.attachments.push(metadata)
      progress(++done, refs.size)
    }
    await json(MANIFEST, manifest)
    zip.end()
    await flush()
    signal.throwIfAborted()
    await destination.close()
    return manifest
  } catch (error) {
    zip.terminate()
    await destination.abort(error).catch(() => undefined)
    throw error
  }
}

export async function inspectBackup(file: File, signal: AbortSignal) {
  signal.throwIfAborted()
  const end = new DataView(await file.slice(-22).arrayBuffer())
  if (end.byteLength !== 22 || end.getUint32(0, true) !== 0x06054b50 ||
      end.getUint32(16, true) + end.getUint32(12, true) !== file.size - 22) {
    throw new Error('Архив обрезан или имеет неподдерживаемый формат.')
  }
  const directoryOffset = end.getUint32(16, true)
  const directoryLength = end.getUint32(12, true)
  if (directoryLength > 32 * 1024 * 1024) throw new Error('Список файлов архива слишком большой.')
  const directory = new DataView(await file.slice(directoryOffset, directoryOffset + directoryLength).arrayBuffer())
  const files = new Map<string, { size: number; offset: number; crc: number }>()
  let cursor = 0
  while (cursor < directory.byteLength) {
    signal.throwIfAborted()
    if (cursor + 46 > directory.byteLength || directory.getUint32(cursor, true) !== 0x02014b50 ||
        directory.getUint16(cursor + 10, true) !== 0) throw new Error('Каталог архива повреждён.')
    const nameLength = directory.getUint16(cursor + 28, true)
    const next = cursor + 46 + nameLength + directory.getUint16(cursor + 30, true) + directory.getUint16(cursor + 32, true)
    if (next > directory.byteLength) throw new Error('Каталог архива обрезан.')
    const name = strFromU8(new Uint8Array(directory.buffer, cursor + 46, nameLength))
    const offset = directory.getUint32(cursor + 42, true)
    const size = directory.getUint32(cursor + 24, true)
    if (files.has(name) || offset + 30 + size > directoryOffset) throw new Error('Некорректный файл в архиве.')
    files.set(name, { size, offset, crc: directory.getUint32(cursor + 16, true) })
    cursor = next
  }

  const manifest = files.get(MANIFEST)
  if (!manifest || manifest.size > MANIFEST_LIMIT) throw new Error('Описание архива отсутствует или слишком велико.')
  async function entry(name: string, type = '') {
    const item = files.get(name)
    if (!item) throw new Error('В архиве отсутствует файл: ' + name)
    const header = new DataView(await file.slice(item.offset, item.offset + 30).arrayBuffer())
    if (header.getUint32(0, true) !== 0x04034b50) throw new Error('Повреждён заголовок файла в архиве.')
    const nameLength = header.getUint16(26, true)
    const nameOffset = item.offset + 30
    const start = nameOffset + nameLength + header.getUint16(28, true)
    if (start + item.size > directoryOffset || await file.slice(nameOffset, nameOffset + nameLength).text() !== name) {
      throw new Error('Файл в архиве обрезан или имеет неверное имя.')
    }
    const blob = file.slice(start, start + item.size, type)
    if (await crc32(blob, signal) !== item.crc) throw new Error('Контрольная сумма не совпала: ' + name)
    return blob
  }
  const metadata = JSON.parse(await (await entry(MANIFEST)).text()) as Manifest
  if (metadata?.version !== 1 || files.size !== end.getUint16(10, true) || !Array.isArray(metadata.attachments) ||
      !files.has('workspace.json') || metadata.attachments.length + 2 !== files.size ||
      new Set(metadata.attachments.map(entry => entry?.path)).size !== metadata.attachments.length ||
      metadata.attachments.some(entry => !entry || typeof entry.path !== 'string' || !entry.path.startsWith('attachments/') ||
        !Number.isSafeInteger(entry.size) || entry.size < 0 || files.get(entry.path)?.size !== entry.size ||
        typeof entry.reference !== 'string' || typeof entry.mime !== 'string') ||
      ![metadata.pages, metadata.databases, metadata.records].every(count => Number.isSafeInteger(count) && count >= 0)) {
    throw new Error('Содержимое архива не соответствует его описанию.')
  }
  const snapshot = files.get('workspace.json')!
  if (snapshot.size > DOCUMENT_LIMIT) throw new Error('Документ в архиве превышает 128 МБ.')
  const document: unknown = JSON.parse(await (await entry('workspace.json')).text())
  verifyDocument(document)
  const refs = references(document)
  if (document.pages.length !== metadata.pages || document.databases.length !== metadata.databases ||
      document.databases.reduce((count, db) => count + db.rows.length, 0) !== metadata.records ||
      refs.size !== metadata.attachments.length ||
      new Set(metadata.attachments.map(item => item.reference)).size !== refs.size ||
      metadata.attachments.some(item => !refs.has(item.reference))) {
    throw new Error('Страницы или ссылки на вложения не совпадают с описанием ZIP.')
  }
  return { metadata, document, entry }
}

const crcTable = Uint32Array.from({ length: 256 }, (_, value) => {
  for (let bit = 0; bit < 8; bit++) value = (value >>> 1) ^ ((value & 1) ? 0xedb88320 : 0)
  return value
})

async function crc32(blob: Blob, signal: AbortSignal) {
  let crc = 0xffffffff
  for await (const bytes of blob.stream()) {
    signal.throwIfAborted()
    for (const byte of bytes) crc = (crc >>> 8) ^ crcTable[(crc ^ byte) & 255]
  }
  return (crc ^ 0xffffffff) >>> 0
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function verifyDocument(value: unknown): asserts value is Workspace {
  function invalid(): never { throw new Error('Документ в архиве имеет неизвестный формат.') }
  if (!record(value) || value.schema !== 1 || !Array.isArray(value.pages) || !Array.isArray(value.databases)) invalid()
  const workspace = value as Workspace
  const ids = new Set<string>()
  for (const page of workspace.pages) {
    if (!page || typeof page.id !== 'string' || !page.id || ids.has(page.id) || typeof page.title !== 'string' ||
        (page.parentId !== null && typeof page.parentId !== 'string') || !validStoredBlocks(page.blocks, editorSchema.blockSchema) ||
        !validStoredLinkedViews(page.linkedViews) || !Array.isArray(page.databaseIds) || !page.databaseIds.every(id => typeof id === 'string')) invalid()
    ids.add(page.id)
  }
  verifyHierarchy(workspace)
  const dbIds = new Set<string>()
  for (const db of workspace.databases) {
    if (!db || typeof db.id !== 'string' || dbIds.has(db.id) || typeof db.name !== 'string' || !Array.isArray(db.fields) ||
        !db.fields.every(field => field && typeof field.id === 'string' && typeof field.name === 'string' && typeof field.kind === 'string' &&
          (field.pairedRelationId === undefined || typeof field.pairedRelationId === 'string') &&
          (field.options === undefined || storedStringList(field.options))) || !validStoredViews(db.views) ||
        !Array.isArray(db.rows) || !db.rows.every(row => row && typeof row.id === 'string' &&
          typeof row.pageId === 'string' && validStoredCells(row.cells))) invalid()
    if (new Set(db.fields.map(field => field.id)).size !== db.fields.length ||
        new Set(db.rows.map(row => row.id)).size !== db.rows.length) {
      throw new Error('В базе «' + db.name + '» повторяющиеся идентификаторы полей или записей.')
    }
    if (hasRecordParentCycle(db.rows)) throw new Error('В базе «' + db.name + '» циклическая вложенность записей.')
    if (db.templates !== undefined && !validStoredRecordTemplates(db.templates, editorSchema.blockSchema)) {
      throw new Error('В архиве повреждён шаблон записи базы «' + db.name + '».')
    }
    dbIds.add(db.id)
  }
}

export async function restoreBackup(backup: Awaited<ReturnType<typeof inspectBackup>>,
  progress: (done: number, total: number) => void, signal: AbortSignal) {
  signal.throwIfAborted()
  const { metadata, entry } = backup
  const document = structuredClone(backup.document)
  const files = new Map<string, Blob>()
  const mapped = new Map<string, string>()
  progress(0, metadata.attachments.length)
  for (const item of metadata.attachments) {
    signal.throwIfAborted()
    const id = crypto.randomUUID()
    const mime = /^(image\/(png|jpeg|gif|webp|avif|bmp|x-icon)|audio\/[a-z0-9.+-]+|video\/[a-z0-9.+-]+|application\/pdf)$/i.test(item.mime)
      ? item.mime : 'application/octet-stream'
    files.set(id, await entry(item.path, mime))
    mapped.set(item.reference, ATTACHMENT_PREFIX + id)
    progress(files.size, metadata.attachments.length)
  }
  function rewrite(value: unknown) {
    if (!value || typeof value !== 'object') return
    const item = value as Record<string, unknown>
    for (const [key, child] of Object.entries(item)) {
      if (typeof child === 'object') { rewrite(child); continue }
      if (typeof child !== 'string' || !['url', 'icon', 'cover', 'titleIcon'].includes(key)) continue
      const prefix = child.startsWith('image:') ? 'image:' : ''
      const reference = mapped.get(child.slice(prefix.length))
      if (reference) item[key] = prefix + reference
    }
  }
  rewrite(document)
  for (const db of document.databases) for (const field of db.fields) if (field.kind === 'files') {
    for (const row of [...db.rows, ...db.templates ?? []]) {
      const cell = row.cells[field.id]
      const files = Array.isArray(cell) ? cell : typeof cell === 'string' ? [cell] : []
      if (files.length) row.cells[field.id] = files.map(entry => {
        const { name, source } = decodeFile(entry)
        return mapped.has(source) ? JSON.stringify({ name, source: mapped.get(source) }) : entry
      })
    }
  }
  const copy = { id: 'copy-' + crypto.randomUUID(), createdAt: new Date().toISOString(), pages: document.pages.length }
  signal.throwIfAborted()
  await saveRestoredCopy(copy, document, files, signal)
  return copy
}
