import { createClient } from '@supabase/supabase-js'
import type { CachedWorkspace, Workspace } from './model'
import { cloudDeadline, cloudReadTimeout, cloudWriteTimeout, supabaseFetch } from './cloudConnection'
import { isNativeAndroid, readCloudProject } from './cloudConfiguration'

const url = import.meta.env.VITE_SUPABASE_URL?.trim()
const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY?.trim()
const project = (isNativeAndroid ? readCloudProject() : null) ?? (url && key ? { url, key } : readCloudProject())
export const cloudProjectUrl = project?.url
export const cloud = project ? createClient(project.url, project.key, { global: { fetch: supabaseFetch } }) : null

let database: Promise<IDBDatabase> | undefined

function openLocal() {
  database ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('listva-notes', 1)
    request.onupgradeneeded = () => {
      request.result.createObjectStore('workspaces')
      request.result.createObjectStore('attachments')
    }
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  }).catch(error => {
    database = undefined
    throw error
  })
  return database
}

export async function readLocal<T>(store: string, key: string): Promise<T | undefined> {
  const db = await openLocal()
  return new Promise((resolve, reject) => {
    const request = db.transaction(store).objectStore(store).get(key)
    request.onsuccess = () => resolve(request.result as T | undefined)
    request.onerror = () => reject(request.error)
  })
}

export async function writeLocal<T>(store: string, key: string, value: T): Promise<void> {
  const db = await openLocal()
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(store, 'readwrite')
    transaction.objectStore(store).put(value, key)
    transaction.oncomplete = () => resolve()
    transaction.onabort = () => reject(transaction.error ?? new Error('Локальное сохранение прервано'))
    transaction.onerror = () => reject(transaction.error)
  })
}

export function updateWorkspaceCache(key: string, update: (current?: CachedWorkspace) => CachedWorkspace | undefined) {
  return updateWorkspaceValue(key, update)
}

export async function updateWorkspaceValue<T>(key: string, update: (current?: T) => T | undefined) {
  const db = await openLocal()
  await new Promise<void>((resolve, reject) => {
    const transaction = db.transaction('workspaces', 'readwrite')
    const store = transaction.objectStore('workspaces')
    const request = store.get(key)
    transaction.oncomplete = () => resolve()
    transaction.onabort = () => reject(transaction.error ?? new Error('Не удалось сохранить пространство.'))
    request.onsuccess = () => {
      try {
        const next = update(request.result)
        if (next && next !== request.result) store.put(next, key)
      } catch (error) {
        reject(error)
        transaction.abort()
      }
    }
  })
}

export type RestoredCopy = { id: string; createdAt: string; pages: number }

const RESTORE_INDEX = 'listva:restored-copies'
export const isCopyScope = (scope: string) => /^copy-[a-f0-9-]{36}$/.test(scope)
export const isLocalScope = (scope: string) => scope === 'local' || isCopyScope(scope)

export async function listRestoredCopies() {
  return await readLocal<RestoredCopy[]>('workspaces', RESTORE_INDEX) ?? []
}

export async function saveRestoredCopy(copy: RestoredCopy, document: Workspace, files: Map<string, Blob>, signal: AbortSignal) {
  const db = await openLocal()
  signal.throwIfAborted()
  await new Promise<void>((resolve, reject) => {
    const transaction = db.transaction(['workspaces', 'attachments'], 'readwrite')
    const abort = () => transaction.abort()
    signal.addEventListener('abort', abort, { once: true })
    transaction.oncomplete = () => { signal.removeEventListener('abort', abort); resolve() }
    transaction.onabort = () => {
      signal.removeEventListener('abort', abort)
      reject(signal.aborted ? signal.reason : transaction.error ?? new Error('Не удалось сохранить копию.'))
    }
    const workspaces = transaction.objectStore('workspaces')
    const attachments = transaction.objectStore('attachments')
    const snapshot: CachedWorkspace = { data: document, revision: null, dirty: false }
    workspaces.put(snapshot, copy.id)
    for (const [id, file] of files) attachments.put(file, id)
    const index = workspaces.get(RESTORE_INDEX)
    index.onsuccess = () => workspaces.put([copy, ...(index.result ?? [])], RESTORE_INDEX)
  })
}

export async function updateLocalSpaces<T extends { id: string }>(fallback: T, update: (items: T[]) => T[],
  created?: { id: string; document: Workspace }) {
  const db = await openLocal()
  await new Promise<void>((resolve, reject) => {
    const transaction = db.transaction('workspaces', 'readwrite')
    const store = transaction.objectStore('workspaces')
    transaction.oncomplete = () => resolve()
    transaction.onabort = () => reject(transaction.error ?? new Error('Не удалось сохранить пространство.'))
    const catalog = store.get('local:spaces')
    catalog.onsuccess = () => {
      const current: T[] = catalog.result ?? [fallback]
      if (created && current.some(space => space.id === created.id)) return
      store.put(update(current), 'local:spaces')
      if (created) {
        const snapshot: CachedWorkspace = { data: created.document, revision: null, dirty: false }
        store.put(snapshot, 'local:' + created.id)
      }
    }
  })
}

export const ATTACHMENT_PREFIX = 'listva-file:'
export const IMPORT_CHUNK_BYTES = 16 * 1024 * 1024

export async function uploadFile(scope: string, file: File) {
  if (file.size > 20 * 1024 * 1024) throw new Error('Размер файла превышает 20 МБ.')
  const id = crypto.randomUUID()
  if (!isLocalScope(scope) && cloud) {
    const { error } = await cloud.storage.from('attachments').upload(scope + '/' + id, file)
    if (error) throw error
  } else {
    await writeLocal('attachments', id, file)
  }
  return ATTACHMENT_PREFIX + id
}

const localFileUrls = new Map<string, string>()

const chunkUrls = new Map<string, Promise<string>>()

export function attachmentParts(scope: string, value: string) {
  function fromCloud(id: string, signal?: AbortSignal) {
    if (!cloud || isLocalScope(scope)) throw new Error('Вложение доступно только в облаке.')
    return cloud.storage.from('attachments').download(scope + '/' + id, {}, { signal }).then(({ data, error }) => {
      if (error) throw error
      return data
    })
  }
  if (value.startsWith(ATTACHMENT_PREFIX)) {
    const id = value.slice(ATTACHMENT_PREFIX.length)
    if (!/^[a-z0-9-]+$/i.test(id)) throw new Error('Некорректная ссылка на вложение.')
    return { mime: '', count: 1, read: async (_index: number, signal?: AbortSignal) => {
      if (!isLocalScope(scope) && cloud) return fromCloud(id, signal)
      const blob = await readLocal<Blob>('attachments', id)
      if (!blob) throw new Error('Вложение недоступно на этом устройстве.')
      return blob
    } }
  }
  const match = /^listva-chunks:([a-f0-9]{64}):([1-9]\d{0,2}):([^:]+)$/.exec(value)
  if (!match) throw new Error('Некорректная ссылка на составное вложение.')
  const [, id, count, mime] = match
  return { mime: decodeURIComponent(mime), count: Number(count),
    read: async (index: number, signal?: AbortSignal) => {
      const key = 'buildin-' + id + '-' + index
      if (!isLocalScope(scope)) return fromCloud(key, signal)
      signal?.throwIfAborted()
      const part = await readLocal<Blob>('attachments', key)
      if (!part) throw new Error('Вложение недоступно на этом устройстве.')
      return part
    } }
}

function resolveChunks(scope: string, value: string) {
  const { count, mime, read } = attachmentParts(scope, value)
  const key = scope + '/' + value
  const cached = chunkUrls.get(key)
  if (cached) return cached

  const download = (async () => {
    const parts: Blob[] = []
    for (let index = 0; index < count; index++) parts.push(await read(index))
    return URL.createObjectURL(new Blob(parts, { type: mime }))
  })().catch(error => {
    chunkUrls.delete(key)
    throw error
  })
  chunkUrls.set(key, download)
  return download
}

export async function resolveFile(scope: string, value: string) {
  if (value.startsWith('listva-chunks:')) return resolveChunks(scope, value)
  if (!value.startsWith(ATTACHMENT_PREFIX)) return value
  const id = value.slice(ATTACHMENT_PREFIX.length)
  if (!isLocalScope(scope) && cloud) {
    const { data, error } = await cloud.storage.from('attachments').createSignedUrl(scope + '/' + id, 3600)
    if (error) throw error
    return data.signedUrl
  }
  const cachedUrl = localFileUrls.get(id)
  if (cachedUrl) return cachedUrl
  const file = await readLocal<Blob>('attachments', id)
  if (!file) throw new Error('Файл недоступен на этом устройстве.')
  const objectUrl = URL.createObjectURL(file)
  localFileUrls.set(id, objectUrl)
  return objectUrl
}

export type CloudWorkspace = { revision: number; document: Workspace; storageRevision?: number }

export async function readCloudHead() {
  if (!cloud) return null
  const { data, error } = await cloud.from('workspaces')
    .select('revision,main_revision:document->mainRevision').abortSignal(AbortSignal.timeout(10_000)).maybeSingle()
  if (error) throw error
  return data as { revision: number; main_revision: number | null } | null
}

export async function readCloud(newerThan?: number): Promise<CloudWorkspace | null> {
  if (!cloud) return null
  const deadline = cloudDeadline(newerThan === undefined ? cloudReadTimeout : 10_000)
  try {
    const query = cloud.from('workspaces').select('revision,document').abortSignal(deadline.signal)
    const { data, error } = await (newerThan === undefined ? query : query.gt('revision', newerThan)).maybeSingle()
    if (deadline.signal.aborted) throw deadline.signal.reason
    if (error) throw error
    return data as CloudWorkspace | null
  } finally { deadline.dispose() }
}

export async function saveCloud(data: Workspace, revision: number | null): Promise<number | null> {
  if (!cloud) return null
  const deadline = cloudDeadline(cloudWriteTimeout)
  try {
    const { data: saved, error } = await cloud.rpc('save_listva_workspace', {
      expected_revision: revision, next_document: data,
    }).abortSignal(deadline.signal)
    if (deadline.signal.aborted) throw deadline.signal.reason
    if (error) throw error
    return saved as number | null
  } finally { deadline.dispose() }
}
