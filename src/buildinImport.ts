import { prepareWorkspaceBlocks } from './workspaceBlocks'
import { strFromU8, Unzip, UnzipInflate } from 'fflate'
import type { Database, Page, Workspace } from './model'
import { cloud, IMPORT_CHUNK_BYTES } from './storage'

type Attachment = { id: string; name: string; mime: string; size: number }
export type BuildinArchive = {
  format: 'listva-buildin-1'
  pages: Page[]
  databases: Database[]
  attachments: Attachment[]
  warnings?: string[]
}
const idPattern = /^buildin-[a-f0-9]{64}$/
const filePattern = /^[a-f0-9]{64}$/


async function readZip(file: File, select: (name: string) => number | undefined,
  use: (name: string, bytes: Uint8Array<ArrayBuffer>) => void | Promise<void>, stop = () => false) {
  const reader = file.stream().getReader()
  const ready: { name: string; bytes: Uint8Array<ArrayBuffer> }[] = []
  const unzip = new Unzip(entry => {
    const limit = select(entry.name)
    const size = entry.originalSize
    if (limit === undefined) {
      if (size === undefined || size > 96 * 1024 * 1024) throw new Error('В архиве есть неподдерживаемая запись.')
      entry.ondata = error => { if (error) throw error }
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
  if (pages.size !== archive.pages.length || databases.size !== archive.databases.length
    || archive.pages.some(page => !idPattern.test(page.id) || typeof page.title !== 'string'
      || !Array.isArray(page.blocks) || !Array.isArray(page.databaseIds)
      || (page.parentId !== null && !pages.has(page.parentId)) || page.parentId === page.id
      || page.databaseIds.some(id => !databases.has(id)))
    || archive.databases.some(database => !idPattern.test(database.id) || typeof database.name !== 'string'
      || !Array.isArray(database.fields) || !Array.isArray(database.rows) || database.rows.some(row => !pages.has(row.pageId)))) {
    throw new Error('Архив содержит повреждённые ссылки или повторяющиеся идентификаторы.')
  }
  for (const attachment of archive.attachments) {
    if (!filePattern.test(attachment.id) || typeof attachment.name !== 'string' || typeof attachment.mime !== 'string'
      || !Number.isSafeInteger(attachment.size) || attachment.size < 0) {
      throw new Error('Архив содержит неполное вложение.')
    }
  }
  return { archive, file }
}

export async function uploadBuildinFiles(scope: string, imported: Awaited<ReturnType<typeof readBuildinArchive>>,
  progress: (done: number, total: number) => void) {
  if (!cloud || scope === 'local') throw new Error('Войдите в «InLife», чтобы загрузить архив в своё пространство.')
  const storage = cloud.storage.from('attachments')
  const { archive, file } = imported
  const remaining = new Map(archive.attachments.map(attachment => ['files/' + attachment.id, attachment]))
  if (remaining.size !== archive.attachments.length) throw new Error('В архиве есть повторяющиеся вложения.')
  if (!remaining.size) return
  let completed = 0
  const uploads = new Set<Promise<void>>()
  let failure: unknown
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
      for (let attempt = 0; ; attempt++) {
        const { error } = await storage.upload(scope + '/' + id, part, { contentType })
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

  try {
    await readZip(file, name => remaining.get(name)?.size, async (name, bytes) => {
      if (failure) throw failure
      const attachment = remaining.get(name)
      if (!attachment || bytes.length !== attachment.size) throw new Error('Архив содержит неполное вложение.')
      remaining.delete(name)
      const task = upload(attachment, bytes)
        .catch(error => { failure ??= error })
        .finally(() => uploads.delete(task))
      uploads.add(task)
      if (uploads.size === 3) await Promise.race(uploads)
    })
  } finally {
    await Promise.all(uploads)
  }
  if (failure) throw failure
  if (remaining.size) throw new Error('Архив содержит неполные вложения.')
}

export function mergeBuildinWorkspace(current: Workspace, archive: BuildinArchive): Workspace {
  const pageIds = new Set(current.pages.map(page => page.id))
  const databaseIds = new Set(current.databases.map(database => database.id))
  const pages = archive.pages.filter(page => !pageIds.has(page.id))
  const databases = archive.databases.filter(database => !databaseIds.has(database.id))
  if (!pages.length && !databases.length) return current
  return prepareWorkspaceBlocks({ ...current, pages: [...current.pages, ...pages], databases: [...current.databases, ...databases] })
}
