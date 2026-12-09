import { withLocalGuide } from './localGuide'
import { decodeFile } from './fieldValues'
import { prepareWorkspaceBlocks } from './workspaceBlocks'
import { useCallback, useEffect, useRef, useState } from 'react'
import { migrateStatusFields, normalizeWorkspaceDates, seedWorkspace, type CachedWorkspace, type Workspace } from './model'
import { ATTACHMENT_PREFIX, attachmentParts, cloud, isCopyScope, isLocalScope, readLocal, updateWorkspaceValue, writeLocal, type CloudWorkspace } from './storage'

import { refreshPublications } from './sharedPublication'
import { MAIN_SPACE, readCloudSpace, saveCloudSpace, workspaceKey } from './spaces'
import { mergeWorkspace } from './workspaceMerge'
import { sameJson } from './workspacePatch'
import { nextSyncAt, syncBackoff } from './syncSchedule'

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
  const baseline = useRef<Workspace | undefined>(undefined)
  const compareBaselineValues = useRef(false)
  const writeAttempt = useRef<{ id: string; snapshot: CachedWorkspace; baseline?: Workspace; compareValues?: boolean } | undefined>(undefined)
  const active = useRef(false)
  const [syncCycle, reschedule] = useState(0)
  const schedule = useRef({ dirtySince: undefined as number | undefined, lastEditAt: 0, lastStartAt: -Infinity,
    failures: 0, retryAt: 0 })
  const publicRevision = useRef(0)
  const publishing = useRef(false)
  const publicQueue = useRef<PublicationUpdate | null>(null)
  const publicRetryAt = useRef(0)
  const publicTimer = useRef<number | undefined>(undefined)
  const refreshShares = useCallback((data: Workspace, revision: number | null) => {
    if (!active.current || revision === null || revision <= publicRevision.current) return
    if (revision >= (publicQueue.current?.revision ?? 0)) publicQueue.current = { data, revision }
    if (publishing.current || publicTimer.current !== undefined) return
    publicTimer.current = window.setTimeout(async () => {
      publicTimer.current = undefined
      if (!active.current) return
      publishing.current = true
      try {
        while (active.current && publicQueue.current) {
          const next = publicQueue.current
          publicQueue.current = null
          try {
            await refreshPublications(spaceId, next.data, next.revision)
            publicRevision.current = next.revision
            publicRetryAt.current = 0
          } catch (error) {
            publicRetryAt.current = Date.now() + 30_000
            console.warn('Не удалось обновить опубликованные страницы.', error)
            break
          }
        }
      } finally { publishing.current = false }
    }, Math.max(2_000, publicRetryAt.current - Date.now()))
  }, [spaceId])
  const pending = useRef<Promise<void> | null>(null)
  const localWrite = useRef<Promise<boolean>>(Promise.resolve(true))
  const [snapshot, setSnapshot] = useState<CachedWorkspace | null>(null)
  const [status, setStatus] = useState<SyncStatus>('loading')
  const [error, setError] = useState('')
  const [recovered, setRecovered] = useState<Workspace>()

  const report = useCallback((cause: unknown, fallback: string) => {
    if (!active.current) return
    const message = cause instanceof Error ? cause.message : cause && typeof cause === 'object' && 'message' in cause && typeof cause.message === 'string' ? cause.message : ''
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

  const assign = useCallback((next: CachedWorkspace, prepare = true, fromCache = false) => {
    const dates = normalizeWorkspaceDates(migrateStatusFields(next.data))
    const prepared = prepare ? prepareWorkspaceBlocks(dates) : dates
    const normalized = prepare && scope === 'local' && spaceId === MAIN_SPACE ? withLocalGuide(prepared) : prepared
    const migrated = normalized !== next.data
    if (migrated) next = { ...next, data: normalized, dirty: next.dirty || !local }
    const attempt = next.dirty ? writeAttempt.current : undefined
    next = { ...next, cloudBase: !local && next.dirty ? baseline.current : undefined,
      cloudAttempt: attempt ? { id: attempt.id, snapshot: attempt.snapshot } : undefined }
    const plan = schedule.current
    if (next.dirty) {
      plan.dirtySince ??= Date.now()
      if (current.current?.data !== next.data) plan.lastEditAt = Date.now()
    } else plan.dirtySince = undefined
    current.current = next
    setSnapshot(next)
    if (!fromCache || migrated) void persist(next)
    return next
  }, [persist, local, scope, spaceId])

  const initialize = useCallback(async () => {
    setStatus('loading')
    setError('')
    try {
      const cached = await readLocal<CachedWorkspace>(STORE, key)
      if (!active.current) return
      if (cached) {
        baseline.current = cached.dirty ? cached.cloudBase : cached.data
        compareBaselineValues.current = !!cached.dirty && !!cached.cloudBase
        if (cached.dirty && cached.cloudAttempt) writeAttempt.current = { ...cached.cloudAttempt,
          baseline: cached.cloudBase, compareValues: true }
        const loaded = assign(cached, true, true)
        setStatus(local ? 'local' : loaded.dirty ? 'saving' : 'saved')
        return
      }
      if (isCopyScope(scope)) throw new Error('Эта резервная копия отсутствует в браузере.')
      const remote = local ? null : await readCloudSpace(spaceId)
      if (!remote && spaceId !== MAIN_SPACE) throw new Error('Пространство недоступно для этого аккаунта или браузера.')
      if (!active.current) return
      if (remote) {
        baseline.current = remote.document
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
    return () => {
      active.current = false
      window.clearTimeout(publicTimer.current)
      publicTimer.current = undefined
    }
  }, [initialize])

  const change = useCallback((update: (workspace: Workspace) => Workspace) => {
    const previous = current.current
    if (!previous) return
    const data = update(previous.data)
    if (data === previous.data) return
    assign({ ...previous, data, dirty: !local }, false)
    if (local) setStatus('local')
    else if (!navigator.onLine) setStatus('offline')
    else if (schedule.current.failures === 0) setStatus('saving')
  }, [assign, local])

  const acceptCloud = useCallback(async (remote: CloudWorkspace) => {
    let localDraft = current.current
    let merged = remote.document
    while (localDraft?.dirty) {
      const result = mergeWorkspace(baseline.current, localDraft.data, remote.document)
      if (result.conflict) {
        const copy = { at: new Date().toISOString(), data: localDraft.data }
        await updateWorkspaceValue<typeof copy[]>(recoveryKey + ':history', history => [...(history ?? []), copy])
        if (active.current) setRecovered(localDraft.data)
      }
      if (!active.current) return
      merged = result.document
      if (localDraft === current.current) break
      localDraft = current.current
    }
    if (!active.current) return
    baseline.current = remote.document
    compareBaselineValues.current = true
    writeAttempt.current = undefined
    const loaded = assign({
      data: merged, revision: remote.revision, storageRevision: remote.storageRevision, dirty: !sameJson(remote.document, merged),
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
      if (!writeAttempt.current && !baseline.current && start.revision !== null) {
        const remote = await readCloudSpace(spaceId)
        if (!active.current) return
        if (!remote) throw new Error('Облачная копия недоступна.')
        if (remote.revision !== start.revision) {
          if (remote.revision < start.revision) throw new Error('Облако вернуло более старую версию. Локальные правки сохранены.')
          await acceptCloud(remote)
          return
        }
        baseline.current = remote.document
        compareBaselineValues.current = true
        const latest = current.current ?? start
        assign({ ...latest, storageRevision: remote.storageRevision }, false)
      }
      if (!writeAttempt.current) {
        const latest = current.current ?? start
        writeAttempt.current = { id: crypto.randomUUID(), snapshot: latest,
          baseline: baseline.current, compareValues: compareBaselineValues.current }
      }
      const attempt = writeAttempt.current
      if (current.current?.cloudAttempt?.id !== attempt.id) assign(current.current ?? start, false)
      if (!await localWrite.current) throw new Error('Локальные правки не удалось сохранить перед отправкой.')
      if (!active.current) return
      const sent = attempt.snapshot
      const saved = await saveCloudSpace(spaceId, sent.data, sent.revision, sent.storageRevision, attempt)
      if (!active.current) return
      writeAttempt.current = undefined
      if (!saved) {
        const remote = await readCloudSpace(spaceId)
        if (!active.current) return
        if (!remote) throw new Error('Облачная копия недоступна.')
        if (spaceId === MAIN_SPACE && remote.revision === sent.revision) {
          baseline.current = remote.document
          compareBaselineValues.current = true
          assign({ ...(current.current ?? sent), storageRevision: remote.storageRevision }, false)
          return
        }
        await acceptCloud(remote)
        return
      }
      baseline.current = sent.data
      compareBaselineValues.current = false
      refreshShares(sent.data, saved.revision)
      const latest = current.current ?? sent
      const next = { ...latest, ...saved, dirty: latest.data !== sent.data }
      assign(next, false)
      setStatus(next.dirty ? 'saving' : 'saved')
    } catch (cause) {
      report(cause, 'Не удалось синхронизировать изменения.')
      throw cause
    }
  }, [acceptCloud, assign, local, refreshShares, report, spaceId])

  const sync = useCallback((manual = false) => {
    if (pending.current) return pending.current
    const plan = schedule.current
    const now = Date.now()
    if (!current.current || !navigator.onLine || (!manual && now < plan.retryAt)) return
    plan.lastStartAt = now
    const task = synchronize().then(() => {
      plan.failures = 0
      plan.retryAt = 0
    }, () => {
      plan.retryAt = Date.now() + syncBackoff(++plan.failures)
    }).finally(() => {
      pending.current = null
      if (active.current) reschedule(value => value + 1)
    })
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
    if (!local) await sync(true)
  }

  useEffect(() => {
    if (local) return
    let timer: number | undefined
    const queue = (focus = false) => {
      window.clearTimeout(timer)
      if (!snapshot || pending.current || !navigator.onLine || (document.hidden && !snapshot.dirty)) return
      const now = Date.now()
      const { dirtySince, lastEditAt, lastStartAt, retryAt } = schedule.current
      const due = nextSyncAt(now, dirtySince, lastEditAt, lastStartAt, retryAt, focus)
      timer = window.setTimeout(() => { void sync() }, due - now)
    }
    const onFocus = () => queue(!document.hidden)
    const onOnline = () => {
      schedule.current.retryAt = 0
      queue(true)
    }
    const onOffline = () => {
      window.clearTimeout(timer)
      setStatus('offline')
    }
    queue()
    window.addEventListener('focus', onFocus)
    window.addEventListener('online', onOnline)
    window.addEventListener('offline', onOffline)
    document.addEventListener('visibilitychange', onFocus)
    return () => {
      window.clearTimeout(timer)
      window.removeEventListener('focus', onFocus)
      window.removeEventListener('online', onOnline)
      window.removeEventListener('offline', onOffline)
      document.removeEventListener('visibilitychange', onFocus)
    }
  }, [snapshot, sync, local, syncCycle])

  return { data: snapshot?.data, change, status, error, recovered, dismissRecovery: () => setRecovered(undefined),
    readRecovery: async () => {
      const history = await readLocal<{ at: string; data: Workspace }[]>(STORE, recoveryKey + ':history')
      if (history?.length) return history
      const copy = await readLocal<Workspace>(STORE, recoveryKey)
      return copy ? [{ at: '', data: copy }] : []
    }, settle, retry }
}
