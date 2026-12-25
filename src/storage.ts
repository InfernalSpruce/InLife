import { shareAttachmentRead, leaseAttachmentRead, type AttachmentUrlEntry } from './attachmentPreview'
import { createClient } from '@supabase/supabase-js'
import type { CachedWorkspace, Workspace } from './model'
import { sameJson } from './workspacePatch'
import { cloudDeadline, cloudReadTimeout, cloudWriteTimeout, supabaseFetch } from './cloudConnection'
import { isNativeAndroid, readCloudProject } from './cloudConfiguration'
import { isSyncSpaceId } from './syncQueue'
import { keepRecoveryCopy, rebaseLocalWorkspace, type LocalWriteBase, type RecoveryCopy } from './workspaceRecovery'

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

const pendingSyncPrefix = (scope: string) => 'pending-sync:' + scope + ':'

export async function readPendingSyncSpaces(scope: string): Promise<string[]> {
  const db = await openLocal()
  const prefix = pendingSyncPrefix(scope)
  return new Promise((resolve, reject) => {
    const keys = db.transaction('workspaces').objectStore('workspaces')
      .getAllKeys(IDBKeyRange.bound(prefix, prefix + '\uffff'))
    keys.onsuccess = () => resolve(keys.result.map(key => typeof key === 'string' ? key.slice(prefix.length) : '').filter(isSyncSpaceId))
    keys.onerror = () => reject(keys.error)
  })
}

export async function writeWorkspaceSnapshot(key: string, value: CachedWorkspace, pending?: {
  scope: string; spaceId: string; recovery?: { key: string; writer: string; knownWriteId?: string }
}) {
  if (!pending || !isSyncSpaceId(pending.spaceId)) return writeLocal('workspaces', key, value)
  const db = await openLocal()
  return new Promise<Workspace | undefined>((resolve, reject) => {
    const transaction = db.transaction('workspaces', 'readwrite')
    const store = transaction.objectStore('workspaces')
    const recovery = pending.recovery
    let preserved: Workspace | undefined
    transaction.oncomplete = () => resolve(preserved)
    transaction.onabort = () => reject(transaction.error ?? new Error('Локальное сохранение прервано.'))
    function write(action: () => void) {
      try { action() } catch (error) { reject(error); transaction.abort() }
    }
    const save = () => {
      const marker = pendingSyncPrefix(pending.scope) + pending.spaceId
      store.put(recovery ? { ...value, cloudWriterId: recovery.writer, localWriteId: crypto.randomUUID() } : value, key)
      if (value.dirty) store.put(true, marker)
      else store.delete(marker)
    }
    if (!recovery) { write(save); return }
    const latest = store.get(key)
    latest.onsuccess = () => write(() => {
      const previous = latest.result as CachedWorkspace | undefined
      if (!previous?.dirty || previous.cloudWriterId === recovery.writer ||
          (recovery.knownWriteId && previous.localWriteId === recovery.knownWriteId) || sameJson(previous.data, value.data)) {
        save()
        return
      }
      // A clean refresh in another tab must leave this draft queued for upload.
      if (!value.dirty) return
      const history = store.get(recovery.key)
      history.onsuccess = () => write(() => {
        const earlier = history.result as RecoveryCopy[] | undefined
        const next = keepRecoveryCopy(earlier, { data: previous.data, at: new Date().toISOString(),
          queued: previous.localWriteId ? { id: previous.localWriteId, base: previous.cloudBase } : undefined })
        if (next !== earlier) store.put(next, recovery.key)
        preserved = previous.data
        save()
      })
    })
  })
}

export async function commitLocalWorkspace(key: string, proposed: CachedWorkspace, base: LocalWriteBase | undefined, recoveryKey: string) {
  const db = await openLocal()
  return new Promise<ReturnType<typeof rebaseLocalWorkspace> & { changed: boolean }>((resolve, reject) => {
    const transaction = db.transaction('workspaces', 'readwrite')
    const store = transaction.objectStore('workspaces')
    let result = { snapshot: proposed, conflict: false, changed: false }
    transaction.oncomplete = () => resolve(result)
    transaction.onabort = () => reject(transaction.error ?? new Error('Не удалось сохранить пространство.'))
    function write(action: () => void) {
      try { action() } catch (error) { reject(error); transaction.abort() }
    }
    const latest = store.get(key)
    latest.onsuccess = () => write(() => {
      const current = latest.result as CachedWorkspace | undefined
      result = { ...rebaseLocalWorkspace(base, proposed, current), changed: false }
      if (current && result.snapshot.data === current.data) {
        result = { ...result, snapshot: current }
      } else {
        result = { ...result, changed: true, snapshot: { ...result.snapshot, localWriteId: crypto.randomUUID() } }
        store.put(result.snapshot, key)
      }
      if (!result.conflict) return
      const history = store.get(recoveryKey)
      history.onsuccess = () => write(() => {
        const previous = history.result as RecoveryCopy[] | undefined
        const next = keepRecoveryCopy(previous, { data: proposed.data, at: new Date().toISOString() })
        if (next !== previous) store.put(next, recoveryKey)
      })
    })
  })
}

export function updateWorkspaceCache(key: string, update: (current?: CachedWorkspace) => CachedWorkspace | undefined) {
  return updateWorkspaceValue<CachedWorkspace>(key, current => {
    const next = update(current)
    return next && next !== current && isLocalScope(key.split(':', 1)[0])
      ? { ...next, localWriteId: crypto.randomUUID() } : next
  })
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

export type RestoredCopy = { id: string; createdAt: string; pages: number; recoverySource?: string }

const RESTORE_INDEX = 'listva:restored-copies'
export const isCopyScope = (scope: string) => /^copy-[a-f0-9-]{36}$/.test(scope)
export const isLocalScope = (scope: string) => scope === 'local' || isCopyScope(scope)

export async function readBackupWorkspace(scope: string, key: string, current: () => Workspace | undefined, settle: () => Promise<boolean>, signal: AbortSignal) {
  if (!await settle()) throw new Error('Сначала нужно сохранить текущие правки.')
  signal.throwIfAborted()
  const source = isLocalScope(scope) ? (await readLocal<CachedWorkspace>('workspaces', key))?.data : current()
  signal.throwIfAborted()
  if (!source) throw new Error('Не удалось прочитать сохранённое пространство для копии.')
  return source
}

export async function listRestoredCopies() {
  return await readLocal<RestoredCopy[]>('workspaces', RESTORE_INDEX) ?? []
}

export async function openLocalRecoveryCopy(sourceKey: string, draft: RecoveryCopy, signal: AbortSignal) {
  const db = await openLocal()
  signal.throwIfAborted()
  return new Promise<RestoredCopy>((resolve, reject) => {
    const transaction = db.transaction('workspaces', 'readwrite')
    const store = transaction.objectStore('workspaces')
    let copy: RestoredCopy
    const cancel = () => {
      try { transaction.abort() }
      catch (error) {
        if (!(error instanceof DOMException && error.name === 'InvalidStateError')) throw error
      }
    }
    signal.addEventListener('abort', cancel, { once: true })
    transaction.oncomplete = () => { signal.removeEventListener('abort', cancel); resolve(copy) }
    transaction.onabort = () => {
      signal.removeEventListener('abort', cancel)
      reject(signal.aborted ? signal.reason : transaction.error ?? new Error('Не удалось создать копию правок.'))
    }
    const index = store.get(RESTORE_INDEX)
    index.onsuccess = () => {
      try {
        const previous = (index.result ?? []) as RestoredCopy[]
        const existing = previous.find(item => item.recoverySource === sourceKey)
        if (existing) { copy = existing; return }
        copy = { id: 'copy-' + crypto.randomUUID(), createdAt: new Date().toISOString(),
          pages: draft.data.pages.length, recoverySource: sourceKey }
        const snapshot: CachedWorkspace = { data: draft.data, revision: null, dirty: false }
        store.put(snapshot, copy.id)
        store.put([copy, ...previous], RESTORE_INDEX)
      } catch (error) {
        reject(error)
        transaction.abort()
      }
    }
  })
}

export async function saveRestoredCopy(copy: RestoredCopy, document: Workspace, files: Map<string, Blob>, signal: AbortSignal) {
  const db = await openLocal()
  signal.throwIfAborted()
  await new Promise<void>((resolve, reject) => {
    const transaction = db.transaction(['workspaces', 'attachments'], 'readwrite')
    let writeError: unknown
    const abort = () => {
      try { transaction.abort() }
      catch (error) {
        if (!(error instanceof DOMException && error.name === 'InvalidStateError')) throw error
      }
    }
    const write = (action: () => void) => {
      try { action() }
      catch (error) { writeError = error; abort() }
    }
    signal.addEventListener('abort', abort, { once: true })
    transaction.oncomplete = () => { signal.removeEventListener('abort', abort); resolve() }
    transaction.onabort = () => {
      signal.removeEventListener('abort', abort)
      reject(signal.aborted ? signal.reason : writeError ?? transaction.error ?? new Error('Не удалось сохранить копию.'))
    }
    write(() => {
      const workspaces = transaction.objectStore('workspaces')
      const attachments = transaction.objectStore('attachments')
      const snapshot: CachedWorkspace = { data: document, revision: null, dirty: false }
      workspaces.put(snapshot, copy.id)
      for (const [id, file] of files) attachments.put(file, id)
      const index = workspaces.get(RESTORE_INDEX)
      index.onsuccess = () => write(() => workspaces.put([copy, ...(index.result ?? [])], RESTORE_INDEX))
    })
  })
}

export async function updateLocalSpaces<T extends { id: string }>(fallback: T, update: (items: T[]) => T[],
  created?: { id: string; document: Workspace }) {
  const db = await openLocal()
  return new Promise<boolean>((resolve, reject) => {
    const transaction = db.transaction('workspaces', 'readwrite')
    const store = transaction.objectStore('workspaces')
    let changed = false
    transaction.oncomplete = () => resolve(changed)
    transaction.onabort = () => reject(transaction.error ?? new Error('Не удалось сохранить пространство.'))
    const catalog = store.get('local:spaces')
    catalog.onsuccess = () => {
      const current: T[] = catalog.result ?? [fallback]
      if (created && current.some(space => space.id === created.id)) return
      store.put(update(current), 'local:spaces')
      changed = true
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

const localFileUrls = new Map<string, AttachmentUrlEntry>()
const chunkUrls = new Map<string, AttachmentUrlEntry>()
const signingFiles = new Map<string, Promise<string>>()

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

function resolveLease(lease: ReturnType<typeof leaseAttachmentRead>, retain?: (release: () => void) => void) {
  if (retain) retain(lease.release)
  else void lease.promise.then(() => setTimeout(lease.release, 60_000), lease.release)
  return lease.promise
}

function resolveChunks(scope: string, value: string, retain?: (release: () => void) => void) {
  const { count, mime, read } = attachmentParts(scope, value)
  const key = scope + '/' + value
  return resolveLease(leaseAttachmentRead(chunkUrls, key, async () => {
    const parts: Blob[] = []
    for (let index = 0; index < count; index++) parts.push(await read(index))
    return URL.createObjectURL(new Blob(parts, { type: mime }))
  }), retain)
}

export async function resolveFile(scope: string, value: string, retain?: (release: () => void) => void) {
  if (value.startsWith('listva-chunks:')) return resolveChunks(scope, value, retain)
  if (!value.startsWith(ATTACHMENT_PREFIX)) return value
  const id = value.slice(ATTACHMENT_PREFIX.length)
  if (!isLocalScope(scope) && cloud) {
    return shareAttachmentRead(signingFiles, scope + '/' + id, async () => {
      const { data, error } = await cloud.storage.from('attachments').createSignedUrl(scope + '/' + id, 3600)
      if (error) throw error
      return data.signedUrl
    })
  }
  return resolveLease(leaseAttachmentRead(localFileUrls, id, async () => {
    const file = await readLocal<Blob>('attachments', id)
    if (!file) throw new Error('Файл недоступен на этом устройстве.')
    return URL.createObjectURL(file)
  }), retain)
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
