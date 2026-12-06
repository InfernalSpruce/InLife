import { withLocalGuide } from './localGuide'
import { decodeFile } from './fieldValues'
import { prepareWorkspaceBlocks } from './workspaceBlocks'
import { useCallback, useEffect, useRef, useState } from 'react'
import { migrateStatusFields, normalizeWorkspaceDates, seedWorkspace, type CachedWorkspace, type Workspace } from './model'
import { ATTACHMENT_PREFIX, attachmentParts, cloud, isCopyScope, isLocalScope, readLocal, writeLocal, type CloudWorkspace } from './storage'

import { refreshPublications } from './sharedPublication'
import { MAIN_SPACE, readCloudSpace, saveCloudSpace, workspaceKey } from './spaces'

type PublicationUpdate = { data: Workspace; revision: number }
type SyncStatus = 'loading' | 'local' | 'saving' | 'saved' | 'offline' | 'error'
const STORE = 'workspaces'

export async function transferLocalFiles(scope: string, workspace: Workspace) {
  if (!cloud || isLocalScope(scope)) throw new Error('Войдите в аккаунт, чтобы скопировать заметки.')
  const visit = function* (value: unknown): Generator<string> {
    if (!value || typeof value !== 'object') return
    for (const [key, child] of Object.entries(value)) {
      const value = typeof child === 'string' && (key === 'icon' || key === 'titleIcon') && child.startsWith('image:') ? child.slice(6) : child
      if ((key === 'url' || key === 'cover' || key === 'icon' || key === 'titleIcon') && typeof value === 'string' &&
        (value.startsWith(ATTACHMENT_PREFIX) || value.startsWith('listva-chunks:'))) {
        yield value
      } else {
        yield* visit(child)
      }
    }
  }
  const references = new Set(visit(workspace))
  for (const database of workspace.databases) {
    const fields = database.fields.filter(field => field.kind === 'files')
    if (!fields.length) continue
    for (const record of [...database.rows, ...(database.templates ?? [])]) for (const field of fields) {
      const cell = record.cells[field.id]
      const entries = Array.isArray(cell) ? cell : typeof cell === 'string' && cell ? [cell] : []
      for (const entry of entries) {
        const { source } = decodeFile(entry)
        if (source.startsWith(ATTACHMENT_PREFIX) || source.startsWith('listva-chunks:')) references.add(source)
      }
    }
  }
  for (const reference of references) {
    const parts = attachmentParts('local', reference)
    const localId = reference.startsWith(ATTACHMENT_PREFIX) ? reference.slice(ATTACHMENT_PREFIX.length) : undefined
    for (let index = 0; index < parts.count; index++) {
      const id = localId ?? 'buildin-' + reference.split(':')[1] + '-' + index
      const { error } = await cloud.storage.from('attachments').upload(scope + '/' + id, await parts.read(index))
      if (error && !('statusCode' in error && String(error.statusCode) === '409')) throw error
    }
  }
}

export function useWorkspace(scope: string, spaceId = MAIN_SPACE) {
  const key = workspaceKey(scope, spaceId)
  const recoveryKey = key + ':conflict-backup'
  const local = isLocalScope(scope)
  const current = useRef<CachedWorkspace | null>(null)
  const publicRevision = useRef(0)
  const publishing = useRef(false)
  const publicQueue = useRef<PublicationUpdate | null>(null)
  const refreshShares = useCallback(async (data: Workspace, revision: number | null) => {
    if (revision === null || Math.max(publicRevision.current, publicQueue.current?.revision ?? 0) >= revision) return
    publicQueue.current = { data, revision }
    if (publishing.current) return
    publishing.current = true
    try {
      while (publicQueue.current) {
        const next: PublicationUpdate = publicQueue.current
        try {
          await refreshPublications(spaceId, next.data, next.revision)
          publicRevision.current = next.revision
        } catch (error) {
          console.warn('Не удалось обновить опубликованные страницы.', error)
        }
        if (publicQueue.current === next) publicQueue.current = null
      }
    } finally { publishing.current = false }
  }, [spaceId])
  const pending = useRef<Promise<void> | null>(null)
  const localWrite = useRef<Promise<boolean>>(Promise.resolve(true))
  const active = useRef(false)
  const [snapshot, setSnapshot] = useState<CachedWorkspace | null>(null)
  const [status, setStatus] = useState<SyncStatus>('loading')
  const [error, setError] = useState('')
  const [recovered, setRecovered] = useState<Workspace>()

  const report = useCallback((cause: unknown, fallback: string) => {
    if (!active.current) return
    const message = cause instanceof Error ? cause.message : ''
    setError(message ? fallback + ' ' + message : fallback)
    setStatus(navigator.onLine ? 'error' : 'offline')
  }, [])

  const persist = useCallback((snapshot: CachedWorkspace) => {
    const write = writeLocal(STORE, key, snapshot).then(() => true, cause => {
      if (localWrite.current === write) report(cause, 'Не удалось сохранить копию в браузере.')
      return false
    })
    localWrite.current = write
    return write
  }, [key, report])

  const assign = useCallback((next: CachedWorkspace, prepare = true) => {
    const dates = normalizeWorkspaceDates(migrateStatusFields(next.data))
    const prepared = prepare ? prepareWorkspaceBlocks(dates) : dates
    const normalized = prepare && scope === 'local' && spaceId === MAIN_SPACE ? withLocalGuide(prepared) : prepared
    if (normalized !== next.data) next = { ...next, data: normalized, dirty: next.dirty || !local }
    current.current = next
    setSnapshot(next)
    void persist(next)
    return next
  }, [persist, local, scope, spaceId])

  const initialize = useCallback(async () => {
    setStatus('loading')
    setError('')
    try {
      const cached = await readLocal<CachedWorkspace>(STORE, key)
      if (!active.current) return
      if (cached) {
        const loaded = assign(cached)
        setStatus(local ? 'local' : loaded.dirty ? 'saving' : 'saved')
        return
      }
      if (isCopyScope(scope)) throw new Error('Эта резервная копия отсутствует в браузере.')
      const remote = local ? null : await readCloudSpace(spaceId)
      if (!remote && spaceId !== MAIN_SPACE) throw new Error('Пространство недоступно для этого аккаунта или браузера.')
      if (!active.current) return
      if (remote) {
        const loaded = assign({ data: remote.document, revision: remote.revision, storageRevision: remote.storageRevision, dirty: false })
        setStatus(loaded.dirty ? 'saving' : 'saved')
      } else {
        assign({ data: seedWorkspace(), revision: null, dirty: !local })
        setStatus(local ? 'local' : 'saving')
      }
    } catch (cause) {
      report(cause, 'Не удалось открыть пространство.')
    }
  }, [assign, key, local, report, scope, spaceId])

  useEffect(() => {
    active.current = true
    void initialize()
    return () => { active.current = false }
  }, [initialize])

  const change = useCallback((update: (workspace: Workspace) => Workspace) => {
    const previous = current.current
    if (!previous) return
    const data = update(previous.data)
    if (data === previous.data) return
    assign({ ...previous, data, dirty: !local }, false)
    if (local) setStatus('local')
    else setStatus(navigator.onLine ? 'saving' : 'offline')
  }, [assign, local])

  const acceptCloud = useCallback(async (remote: CloudWorkspace) => {
    let localDraft = current.current
    while (localDraft?.dirty) {
      await writeLocal(STORE, recoveryKey, localDraft.data)
      if (!active.current) return
      if (localDraft === current.current) break
      localDraft = current.current
    }
    if (!active.current) return
    if (localDraft?.dirty) setRecovered(localDraft.data)
    const loaded = assign({
      data: remote.document, revision: remote.revision, storageRevision: remote.storageRevision, dirty: false,
    })
    if (!loaded.dirty) void refreshShares(loaded.data, loaded.revision)
    setStatus(loaded.dirty ? 'saving' : 'saved')
  }, [assign, recoveryKey, refreshShares])

  const synchronize = useCallback(async () => {
    const start = current.current
    if (local || !start || !active.current) return
    if (!navigator.onLine) {
      setStatus('offline')
      return
    }
    setError('')
    try {
      if (!start.dirty) {
        const remote = await readCloudSpace(spaceId, start.revision ?? 0, start.storageRevision)
        if (!active.current || current.current !== start) return
        if (remote && remote.revision > (start.revision ?? 0)) {
          await acceptCloud(remote)
        } else {
          if (remote && start.storageRevision !== remote.storageRevision) {
            assign({ ...start, storageRevision: remote.storageRevision }, false)
          }
          void refreshShares(start.data, start.revision)
          setStatus('saved')
        }
        return
      }
      setStatus('saving')
      const saved = await saveCloudSpace(spaceId, start.data, start.revision, start.storageRevision)
      if (saved) void refreshShares(start.data, saved.revision)
      if (!active.current) return
      if (!saved) {
        const remote = await readCloudSpace(spaceId)
        if (!active.current) return
        if (!remote) throw new Error('Облачная копия недоступна.')
        if (spaceId === MAIN_SPACE && remote.revision === start.revision) {
          assign({ ...(current.current ?? start), storageRevision: remote.storageRevision }, false)
          return
        }
        await acceptCloud(remote)
        return
      }
      const latest = current.current ?? start
      const next = { ...latest, ...saved, dirty: latest.data !== start.data }
      assign(next, false)
      setStatus(next.dirty ? 'saving' : 'saved')
    } catch (cause) {
      report(cause, 'Не удалось синхронизировать изменения.')
    }
  }, [acceptCloud, assign, local, refreshShares, report, scope, spaceId])

  const sync = useCallback(async () => {
    const running = pending.current
    if (running) {
      await running
      if (!current.current?.dirty || pending.current) return
    }
    const task = synchronize().finally(() => { pending.current = null })
    pending.current = task
    return task
  }, [synchronize])

  async function settle(): Promise<'saved' | 'device' | 'failed'> {
    await pending.current
    let snapshot = current.current
    while (snapshot?.dirty) {
      const expected = snapshot.revision
      await sync()
      snapshot = current.current
      if (snapshot?.revision === expected) break
    }
    let write = localWrite.current
    let durable = await write
    while (write !== localWrite.current) {
      write = localWrite.current
      durable = await write
    }
    if (!local && current.current && !current.current.dirty) return 'saved'
    if (!durable) return 'failed'
    return current.current?.dirty ? 'device' : 'saved'
  }

  async function retry() {
    const snapshot = current.current
    if (!snapshot) return initialize()
    if (!await localWrite.current) {
      if (current.current === snapshot && !await persist(snapshot)) return
      setError('')
      if (local) setStatus('local')
    }
    if (!local) await sync()
  }

  useEffect(() => {
    if (local || !snapshot?.dirty) return
    const timer = window.setTimeout(sync, 350)
    return () => window.clearTimeout(timer)
  }, [snapshot, sync, local])

  const dirty = Boolean(snapshot?.dirty)
  useEffect(() => {
    if (local || !dirty) return
    const timer = window.setTimeout(sync, 1_500)
    return () => window.clearTimeout(timer)
  }, [dirty, local, sync])

  const loaded = snapshot !== null
  useEffect(() => {
    if (!local && loaded && current.current && !current.current.dirty) void sync()
  }, [loaded, local, sync])

  useEffect(() => {
    if (local) return
    const onFocus = () => { if (!document.hidden) void sync() }
    const timer = window.setInterval(onFocus, 3500)
    window.addEventListener('focus', onFocus)
    window.addEventListener('online', onFocus)
    document.addEventListener('visibilitychange', onFocus)
    return () => {
      window.clearInterval(timer)
      window.removeEventListener('focus', onFocus)
      window.removeEventListener('online', onFocus)
      document.removeEventListener('visibilitychange', onFocus)
    }
  }, [sync, local])

  return { data: snapshot?.data, change, status, error, recovered, dismissRecovery: () => setRecovered(undefined),
    readRecovery: () => readLocal<Workspace>(STORE, recoveryKey), settle, retry }
}
