import { prepareWorkspaceBlocks } from './workspaceBlocks'
import { strFromU8, Unzip, UnzipInflate } from 'fflate'
import { dateInputValue, normalizeWorkspaceDates, type Database, type Page, type Workspace } from './model'
import { cloud, IMPORT_CHUNK_BYTES, isLocalScope, writeLocal } from './storage'

type Attachment = { id: string; name: string; mime: string; size: number }
export type BuildinArchive = {
  format: 'listva-buildin-1'
  space?: { id: string; name: string }
  pages: Page[]
  databases: Database[]
  attachments: Attachment[]
  warnings?: string[]
}
const idPattern = /^buildin-[a-f0-9]{64}$/
const filePattern = /^[a-f0-9]{64}$/

function normalizeBuildinDatabase(database: Database): Database {
  const dateFields = database.fields.filter(field => field.kind === 'date')
  if (!dateFields.length) return database
  const rows = database.rows.map(row => {
    let cells = row.cells
    for (const field of dateFields) {
      const raw: unknown = cells[field.id]
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue
      const value = 'date' in raw ? raw.date : raw
      const start = value && typeof value === 'object' && 'start' in value && typeof value.start === 'string' ? value.start : ''
      const end = value && typeof value === 'object' && 'end' in value && typeof value.end === 'string' ? value.end : ''
      cells = { ...cells }
      if (dateInputValue(start)) cells[field.id] = dateInputValue(end) ? start + '|' + end : start
      else delete cells[field.id]
    }
    return cells === row.cells ? row : { ...row, cells }
  })
  return rows.some((row, i) => row !== database.rows[i]) ? { ...database, rows } : database
}

async function readZip(file: File, select: (name: string) => number | undefined,
  use: (name: string, bytes: Uint8Array<ArrayBuffer>) => void | Promise<void>, stop = () => false) {
  const reader = file.stream().getReader()
  const ready: { name: string; bytes: Uint8Array<ArrayBuffer> }[] = []
  const unzip = new Unzip(entry => {
    const limit = select(entry.name)
    const size = entry.originalSize
    if (limit === undefined) {
      if (size === undefined || size > 96 * 1024 * 1024) throw new Error('В архиве есть неподдерживаемая запись.')
      return
    } else {
      if (size === undefined || size > limit) throw new Error('Размер записи в архиве превышает ожидаемый.')
      const bytes = new Uint8Array(size)
      let offset = 0
      entry.ondata = (error, data, final) => {
        if (error) throw error
        if (offset + data.length > bytes.length) throw new Error('В архиве изменился размер записи.')
        bytes.set(data, offset)
        offset += data.length
        if (final) {
          if (offset !== size) throw new Error('Запись в архиве повреждена.')
          ready.push({ name: entry.name, bytes })
        }
      }
    }
    entry.start()
  })
  unzip.register(UnzipInflate)
  try {
    while (!stop()) {
      const next = await reader.read()
      unzip.push(next.value ?? new Uint8Array(), next.done)
      for (const entry of ready) await use(entry.name, entry.bytes)
      ready.length = 0
      if (next.done) break
    }
  } finally {
    await reader.cancel()
    reader.releaseLock()
  }
}

export async function readBuildinArchive(file: File) {
  let manifest: Uint8Array | undefined
  await readZip(file, name => name === 'manifest.json' ? 32 * 1024 * 1024 : undefined,
    (_name, bytes) => { manifest = bytes }, () => !!manifest)
  if (!manifest) throw new Error('В архиве отсутствует manifest.json.')
  const archive = JSON.parse(strFromU8(manifest)) as BuildinArchive

  if (archive.format !== 'listva-buildin-1' || !Array.isArray(archive.pages)
    || !Array.isArray(archive.databases) || !Array.isArray(archive.attachments)) {
    throw new Error('Этот ZIP не является архивом импорта Buildin.')
  }
  const pages = new Set(archive.pages.map(page => page.id))
  const databases = new Set(archive.databases.map(database => database.id))
  if (archive.space && (typeof archive.space.id !== 'string' || typeof archive.space.name !== 'string')) {
    throw new Error('В архиве отсутствуют корректные данные пространства.')
  }
  if (pages.size !== archive.pages.length || databases.size !== archive.databases.length
    || archive.pages.some(page => !idPattern.test(page.id) || typeof page.title !== 'string'
      || !Array.isArray(page.blocks) || !Array.isArray(page.databaseIds)
      || (page.parentId !== null && !pages.has(page.parentId)) || page.parentId === page.id
      || page.databaseIds.some(id => !databases.has(id)))
    || archive.databases.some(database => !idPattern.test(database.id) || typeof database.name !== 'string'
      || !Array.isArray(database.fields) || !Array.isArray(database.rows)
      || new Set(database.fields.map(field => field.id)).size !== database.fields.length
      || new Set(database.rows.map(row => row.id)).size !== database.rows.length
      || new Set(database.rows.map(row => row.pageId)).size !== database.rows.length
      || database.rows.some(row => !pages.has(row.pageId) || !row.cells || typeof row.cells !== 'object' || Array.isArray(row.cells)))) {
    throw new Error('Архив содержит повреждённые ссылки или повторяющиеся идентификаторы.')
  }
  for (const attachment of archive.attachments) {
    if (!filePattern.test(attachment.id) || typeof attachment.name !== 'string' || typeof attachment.mime !== 'string'
      || !Number.isSafeInteger(attachment.size) || attachment.size < 0) {
      throw new Error('Архив содержит неполное вложение.')
    }
  }
  return { archive: { ...archive, databases: archive.databases.map(normalizeBuildinDatabase) }, file }
}

export async function uploadBuildinFiles(scope: string, imported: Awaited<ReturnType<typeof readBuildinArchive>>,
  progress: (done: number, total: number) => void) {
  const local = isLocalScope(scope)
  const storage = cloud?.storage.from('attachments')
  if (!local && !storage) throw new Error('Облако InLife недоступно.')
  const { archive, file } = imported
  const remaining = new Map(archive.attachments.map(attachment => ['files/' + attachment.id, attachment]))
  if (remaining.size !== archive.attachments.length) throw new Error('В архиве есть повторяющиеся вложения.')
  if (!remaining.size) return
  let completed = 0
  async function upload(attachment: Attachment, bytes: Uint8Array<ArrayBuffer>) {
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))
    if (Array.from(digest, value => value.toString(16).padStart(2, '0')).join('') !== attachment.id) {
      throw new Error('Контрольная сумма вложения не совпала: ' + attachment.name)
    }
    const chunks = Math.max(1, Math.ceil(bytes.length / IMPORT_CHUNK_BYTES))
    for (let index = 0; index < chunks; index++) {
      const part = chunks === 1 ? bytes : bytes.subarray(index * IMPORT_CHUNK_BYTES, (index + 1) * IMPORT_CHUNK_BYTES)
      const id = 'buildin-' + attachment.id + (chunks === 1 ? '' : '-' + index)
      const contentType = chunks === 1 ? attachment.mime || 'application/octet-stream' : 'application/octet-stream'
      if (local) {
        await writeLocal('attachments', id, new Blob([part], { type: contentType }))
        continue
      }
      for (let attempt = 0; ; attempt++) {
        const { error } = await storage!.upload(scope + '/' + id, part, { contentType })
        if (!error) break
        const status = 'statusCode' in error ? Number(error.statusCode) : undefined
        if (status === 409) break
        if (attempt === 2 || !(status === 408 || status === 429 || (status && status >= 500) || error.name === 'StorageUnknownError')) {
          throw new Error(attachment.name + ' · ' + error.message)
        }
        await new Promise(resolve => setTimeout(resolve, 750 * 2 ** attempt))
      }
    }
    progress(++completed, archive.attachments.length)
  }

  await readZip(file, name => remaining.get(name)?.size, async (name, bytes) => {
      const attachment = remaining.get(name)
      if (!attachment || bytes.length !== attachment.size) throw new Error('Архив содержит неполное вложение.')
      await upload(attachment, bytes)
      remaining.delete(name)
  }, () => !remaining.size)
  if (remaining.size) throw new Error('Архив содержит неполные вложения.')
}

export async function buildinSpaceId(archive: BuildinArchive) {
  const ids = [...archive.pages.map(page => page.id), ...archive.databases.map(database => database.id)].sort()
  const identity = archive.space?.id ? 'source:' + archive.space.id : 'legacy:' + ids.join('\n')
  const sum = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(identity))
  const hex = Array.from(new Uint8Array(sum), byte => byte.toString(16).padStart(2, '0')).join('')
  return 'space-' + [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20, 32)].join('-')
}

export function mergeBuildinWorkspace(current: Workspace, archive: BuildinArchive, repairDates = false): Workspace {
  const pageIds = new Set(current.pages.map(page => page.id))
  const databaseIds = new Set(current.databases.map(database => database.id))
  const pages = archive.pages.filter(page => !pageIds.has(page.id))
  const incoming = new Map(archive.databases.map(database => [database.id, database]))
  let updated = false
  const existing = current.databases.map(database => {
    const source = incoming.get(database.id)
    if (!source) return database
    const fields = new Set(database.fields.map(field => field.id))
    const extraFields = source.fields.filter(field => !fields.has(field.id))
    const dates = [...database.fields, ...extraFields].filter(field => field.kind === 'date').map(field => field.id)
    const rowsByPage = new Map(source.rows.map(row => [row.pageId, row]))
    const rowIds = new Set(database.rows.map(row => row.id))
    const rowPages = new Set(database.rows.map(row => row.pageId))
    const additions = source.rows.filter(row => !rowIds.has(row.id) && !rowPages.has(row.pageId))
    let rows = database.rows
    if (repairDates && dates.length) rows = database.rows.map(row => {
      const candidate = rowsByPage.get(row.pageId)
      const missing = dates.filter(id => (row.cells[id] === undefined || row.cells[id] === '') && typeof candidate?.cells[id] === 'string' && candidate.cells[id])
      if (!candidate || !missing.length) return row
      updated = true
      return { ...row, cells: { ...row.cells, ...Object.fromEntries(missing.map(id => [id, candidate.cells[id]])) } }
    })
    if (extraFields.length || additions.length || rows.some((row, i) => row !== database.rows[i])) {
      updated = true
      return { ...database, fields: [...database.fields, ...extraFields], rows: [...rows, ...additions] }
    }
    return database
  })
  const databases = archive.databases.filter(database => !databaseIds.has(database.id))
  if (!pages.length && !databases.length && !updated) return current
  return prepareWorkspaceBlocks(normalizeWorkspaceDates({
    ...current, pages: [...current.pages, ...pages], databases: [...existing, ...databases],
  }))
}
