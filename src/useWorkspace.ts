import { withLocalGuide } from './localGuide'
import { decodeFile } from './fieldValues'
import { prepareWorkspaceBlocks } from './workspaceBlocks'
import { editorSchema } from './editorSchema'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { migrateStatusFields, normalizeWorkspaceDates, seedWorkspace, type CachedWorkspace, type Page, type Workspace } from './model'
import { readPageHistory, recordPageHistory } from './pageHistoryStore'
import { ATTACHMENT_PREFIX, attachmentParts, cloud, commitLocalWorkspace, isCopyScope, isLocalScope, readLocal, updateWorkspaceValue, writeWorkspaceSnapshot, type CloudWorkspace } from './storage'

import { refreshPublications } from './sharedPublication'
import { MAIN_SPACE, readCloudSpace, saveCloudSpace, workspaceKey } from './spaces'
import { mergeWorkspace } from './workspaceMerge'
import { keepRecoveryCopy, reconcileQueuedDrafts, settleQueuedDrafts, type LocalWriteBase, type RecoveryCopy } from './workspaceRecovery'
import { sameJson } from './workspacePatch'
import { afterRejectedSyncWrite, nextSyncAt, syncBackoff } from './syncSchedule'
import { notifySyncQueue } from './syncQueue'
import { workspaceUnloadGuard } from './workspaceUnload'
import { applyDurablePageHistory, recordAfterWorkspaceWrite } from './workspaceHistoryRestore'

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

export function useWorkspace(scope: string, spaceId = MAIN_SPACE, background = false) {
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
  const unloadGuard = useMemo(() => background ? undefined : workspaceUnloadGuard(window), [background])
  useEffect(() => () => unloadGuard?.clear(), [unloadGuard])
  const localBase = useRef<LocalWriteBase | undefined>(undefined)
  const cloudWriter = useRef<string | undefined>(undefined)
  const cloudKnownWriteId = useRef<string | undefined>(undefined)
  const localChannel = useRef<BroadcastChannel | undefined>(undefined)
  const announcedDirty = useRef<boolean | undefined>(undefined)
  const [snapshot, setSnapshot] = useState<CachedWorkspace | null>(null)
  const [status, setStatus] = useState<SyncStatus>('loading')
  const [error, setError] = useState('')
  const [recovered, setRecovered] = useState<Workspace>()
  const initializing = useRef(false)
  const historyWrites = useRef<Promise<void>>(Promise.resolve())

  const trackHistory = useCallback((before: Workspace | undefined, after: Workspace, saved: Promise<boolean>, forced = false, skip?: string) => {
    if (!before || before.pages === after.pages) return
    const previous = new Map(before.pages.map(page => [page.id, page]))
    const pairs = after.pages.flatMap(page => {
      const earlier = previous.get(page.id)
      return earlier && earlier !== page && page.id !== skip && !page.trashed ? [[earlier, page] as const] : []
    })
    if (!pairs.length) return
    const editedAt = Date.now()
    historyWrites.current = historyWrites.current.then(() => recordAfterWorkspaceWrite(saved, async () => {
      for (const [earlier, page] of pairs) {
        try { await recordPageHistory(key, earlier, page, forced ? 'restore' : 'edit', editedAt, editorSchema.blockSchema) }
        catch (error) { console.warn('Не удалось записать версию страницы.', error) }
      }
    }))
  }, [key])

  const report = useCallback((cause: unknown, fallback: string) => {
    if (!active.current) return
    const message = cause instanceof Error ? cause.message : cause && typeof cause === 'object' && 'message' in cause && typeof cause.message === 'string' ? cause.message : ''
    setError(message ? fallback + ' ' + message : fallback)
    setStatus(navigator.onLine ? 'error' : 'offline')
  }, [])

  const persist = useCallback((snapshot: CachedWorkspace) => {
    const request = local ? localWrite.current.then(async () => {
      const { snapshot: saved, conflict, changed } = await commitLocalWorkspace(key, snapshot, localBase.current, recoveryKey + ':history')
      const latest = localWrite.current === write
      localBase.current = latest || saved.data === snapshot.data ? saved : { data: snapshot.data }
      if (!active.current) return
      try { if (changed) localChannel.current?.postMessage('saved') }
      catch { /* The local transaction has already committed. */ }
      if (conflict) setRecovered(snapshot.data)
      if (latest) {
        current.current = saved
        if (saved.data !== snapshot.data) setSnapshot(saved)
        setError('')
        setStatus('local')
      }
    }) : writeWorkspaceSnapshot(key, snapshot, { scope, spaceId, recovery: {
      key: recoveryKey + ':history', writer: cloudWriter.current ??= crypto.randomUUID(), knownWriteId: cloudKnownWriteId.current,
    } }).then(preserved => { if (preserved && active.current) setRecovered(preserved) })
    const write = request.then(() => {
      if (!local && localWrite.current === write && announcedDirty.current !== snapshot.dirty) {
        announcedDirty.current = snapshot.dirty
        notifySyncQueue(scope, spaceId, snapshot.dirty, true)
      }
      return true
    }, cause => {
      if (localWrite.current === write) report(cause, 'Не удалось сохранить копию в браузере.')
      return false
    })
    localWrite.current = write
    if (local || snapshot.dirty) unloadGuard?.watch(write)
    else unloadGuard?.clear()
    return write
  }, [key, local, recoveryKey, report, scope, spaceId, unloadGuard])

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

  const loadCached = useCallback((cached: CachedWorkspace) => {
    if (local) localBase.current = cached
    else cloudKnownWriteId.current = cached.localWriteId
    if (!local && cached.dirty) notifySyncQueue(scope, spaceId, true)
    baseline.current = cached.dirty ? cached.cloudBase : cached.data
    compareBaselineValues.current = !!cached.dirty && !!cached.cloudBase
    writeAttempt.current = cached.dirty && cached.cloudAttempt
      ? { ...cached.cloudAttempt, baseline: cached.cloudBase, compareValues: true } : undefined
    return assign(cached, true, true)
  }, [assign, local, scope, spaceId])

  const initialize = useCallback(async () => {
    if (initializing.current) return
    initializing.current = true
    setStatus('loading')
    setError('')
    try {
      const cached = await readLocal<CachedWorkspace>(STORE, key)
      if (!active.current) return
      if (background && !cached?.dirty) {
        notifySyncQueue(scope, spaceId, false)
        setStatus('saved')
        return
      }
      if (cached) {
        const loaded = loadCached(cached)
        setStatus(local ? 'local' : !navigator.onLine ? 'offline' : loaded.dirty ? 'saving' : 'saved')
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
    } finally { initializing.current = false }
  }, [assign, background, key, loadCached, local, report, scope, spaceId])

  useEffect(() => {
    active.current = true
    void initialize()
    return () => {
      active.current = false
      window.clearTimeout(publicTimer.current)
      publicTimer.current = undefined
    }
  }, [initialize])

  useEffect(() => {
    if (!local) return
    let done = false
    let deferred = false
    let timer: number | undefined
    let channel: BroadcastChannel | undefined
    try { if (typeof BroadcastChannel !== 'undefined') channel = new BroadcastChannel('inlife:local:' + key) }
    catch { /* Refresh on window focus still works without a channel. */ }
    localChannel.current = channel

    const editing = () => !!document.activeElement?.closest('input, textarea, [contenteditable="true"]')
    async function refresh() {
      if (done || !current.current) return
      if (editing()) { deferred = true; return }
      deferred = false
      const saving = localWrite.current
      if (!await saving) return
      const saved = await readLocal<CachedWorkspace>(STORE, key)
      if (done || saving !== localWrite.current || !saved?.localWriteId ||
          saved.localWriteId === current.current?.localWriteId) return
      if (editing()) { deferred = true; return }
      localBase.current = saved
      assign(saved, true, true)
    }
    function scheduleRefresh() {
      window.clearTimeout(timer)
      timer = window.setTimeout(() => { void refresh().catch(() => undefined) }, 100)
    }
    const finishEditing = () => { if (deferred) scheduleRefresh() }
    channel?.addEventListener('message', scheduleRefresh)
    window.addEventListener('focus', scheduleRefresh)
    document.addEventListener('focusout', finishEditing)
    return () => {
      done = true
      window.clearTimeout(timer)
      window.removeEventListener('focus', scheduleRefresh)
      document.removeEventListener('focusout', finishEditing)
      localChannel.current = undefined
      channel?.close()
    }
  }, [assign, key, local])

  const change = useCallback((update: (workspace: Workspace) => Workspace, skipHistoryFor?: string) => {
    const previous = current.current
    if (!previous) return
    const data = update(previous.data)
    if (data === previous.data) return
    const next = assign({ ...previous, data, dirty: !local }, false)
    trackHistory(previous.data, next.data, localWrite.current, false, skipHistoryFor)
    if (local) setStatus('local')
    else if (!navigator.onLine) setStatus('offline')
    else if (schedule.current.failures === 0) setStatus('saving')
  }, [assign, local, trackHistory])

  async function getPageHistory(pageId: string) {
    await historyWrites.current
    return readPageHistory(key, pageId)
  }

  async function applyPageHistory(expected: Page, update: (workspace: Workspace) => Workspace) {
    let at = 0
    const result = await applyDurablePageHistory(expected, update, {
      read: () => active.current ? current.current?.data : undefined,
      waitForHistory: () => historyWrites.current,
      save: next => {
        at = Date.now()
        change(() => next, expected.id)
        return localWrite.current
      },
      queueHistory: task => {
        const queued = historyWrites.current.then(task).catch(error => {
          console.warn('Не удалось записать версию восстановленной страницы.', error)
        })
        historyWrites.current = queued
        return queued
      },
      record: (before, after) => recordPageHistory(key, before, after, 'restore', at, editorSchema.blockSchema),
    })
    if (result === 'unsaved') throw new Error('Восстановление ещё не сохранено на устройстве.')
    return result === 'changed'
  }

  const acceptCloud = useCallback(async (remote: CloudWorkspace) => {
    let localDraft = current.current
    let merged = remote.document
    let hasConflict = false
    while (localDraft?.dirty) {
      const result = mergeWorkspace(baseline.current, localDraft.data, remote.document)
      if (result.conflict) {
        hasConflict = true
        const copy = { at: new Date().toISOString(), data: localDraft.data }
        await updateWorkspaceValue<RecoveryCopy[]>(recoveryKey + ':history', history => keepRecoveryCopy(history, copy))
        if (active.current) setRecovered(localDraft.data)
      }
      if (!active.current) return
      merged = result.document
      if (localDraft === current.current) break
      localDraft = current.current
    }
    if (!active.current) return
    const before = current.current?.data
    baseline.current = remote.document
    compareBaselineValues.current = true
    writeAttempt.current = undefined
    const loaded = assign({
      data: merged, revision: remote.revision, storageRevision: remote.storageRevision, dirty: !sameJson(remote.document, merged),
    })
    trackHistory(before, loaded.data, localWrite.current, hasConflict)
    if (!loaded.dirty) void refreshShares(loaded.data, loaded.revision)
    setStatus(loaded.dirty ? 'saving' : 'saved')
  }, [assign, recoveryKey, refreshShares, trackHistory])

  const reconcileSiblingDrafts = useCallback(async (start: CachedWorkspace) => {
    if (writeAttempt.current || !baseline.current) return false
    const historyKey = recoveryKey + ':history'
    const history = await readLocal<RecoveryCopy[]>(STORE, historyKey).catch(error => {
      console.warn('Не удалось проверить сохранённые черновики вкладок.', error)
      return undefined
    })
    if (!active.current || current.current !== start) return true
    if (!history?.some(item => item.queued)) return false
    const { data, handled, conflicts } = reconcileQueuedDrafts(start.data, history)
    if (data !== start.data) {
      const next = assign({ ...start, data, dirty: true }, false)
      trackHistory(start.data, next.data, localWrite.current)
      setStatus('saving')
      if (!await localWrite.current) throw new Error('Объединённый черновик пока не сохранился на устройстве.')
    }
    await updateWorkspaceValue<RecoveryCopy[]>(historyKey, previous => settleQueuedDrafts(previous, handled)).catch(error => {
      console.warn('Отметку об объединении черновиков не удалось записать.', error)
    })
    if (active.current) {
      if (conflicts.length) setRecovered(conflicts[conflicts.length - 1])
      else setRecovered(previous => previous && history.some(item => item.queued && handled.has(item.queued.id) && sameJson(previous, item.data))
        ? undefined : previous)
    }
    return current.current !== start
  }, [assign, recoveryKey, trackHistory])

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
        const cached = await readLocal<CachedWorkspace>(STORE, key)
        if (!active.current || current.current !== start) return
        if (cached?.dirty) {
          loadCached(cached)
          setStatus('saving')
          return
        }
        if (await reconcileSiblingDrafts(start)) return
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
      if (await reconcileSiblingDrafts(start)) return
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
      if (!await localWrite.current) {
        if (!active.current) return
        const latest = current.current
        if (!latest || !await persist(latest)) throw new Error('Локальные правки пока не сохранились. Синхронизация повторится автоматически.')
      }
      if (!active.current) return
      const sent = attempt.snapshot
      let saved = await saveCloudSpace(spaceId, sent.data, sent.revision, sent.storageRevision, attempt)
      if (!active.current) return
      if (!saved) {
        const remote = await readCloudSpace(spaceId)
        if (!active.current) return
        if (!remote) throw new Error('Облачная копия недоступна.')
        const action = afterRejectedSyncWrite(sent, remote, spaceId === MAIN_SPACE)
        if (action === 'retry') throw new Error('Облако не подтвердило запись. Черновик сохранён, повторим автоматически.')
        if (action === 'refresh-storage') {
          writeAttempt.current = undefined
          baseline.current = remote.document
          compareBaselineValues.current = true
          assign({ ...(current.current ?? sent), storageRevision: remote.storageRevision }, false)
          return
        }
        if (action === 'merge') {
          await acceptCloud(remote)
          return
        }
        saved = { revision: remote.revision, storageRevision: remote.storageRevision }
      }
      writeAttempt.current = undefined
      baseline.current = sent.data
      compareBaselineValues.current = false
      refreshShares(sent.data, saved.revision)
      const latest = current.current ?? sent
      const next = { ...latest, ...saved, dirty: latest.data !== sent.data }
      const committed = assign(next, false)
      if (!committed.dirty && await reconcileSiblingDrafts(committed)) return
      setStatus(next.dirty ? 'saving' : 'saved')
    } catch (cause) {
      report(cause, 'Не удалось синхронизировать изменения.')
      throw cause
    }
  }, [acceptCloud, assign, key, loadCached, local, persist, reconcileSiblingDrafts, refreshShares, report, spaceId])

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

  async function settle(deviceOnly = false): Promise<'saved' | 'device' | 'failed'> {
    if (!deviceOnly) {
      await pending.current
      let snapshot = current.current
      while (snapshot?.dirty) {
        const expected = snapshot.revision
        await sync()
        snapshot = current.current
        if (snapshot?.revision === expected) break
      }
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

  async function repairImportArtifacts(expected: Workspace, updated: Workspace) {
    // Use the ordinary durable save and revision-based sync path, never replace a remote document directly.
    if (await settle() !== 'saved') throw new Error('В пространстве есть несохранённые правки. Сначала завершите синхронизацию.')
    if (!local) {
      await sync(true)
      if (!current.current || current.current.dirty) throw new Error('Сначала завершите синхронизацию.')
      const remote = await readCloudSpace(spaceId)
      if (!remote || remote.revision !== current.current.revision || !sameJson(remote.document, expected)) {
        throw new Error('Облачная версия изменилась. Повторите поиск после синхронизации.')
      }
      const cached = await readLocal<CachedWorkspace>(STORE, key)
      if (cached?.dirty) throw new Error('Есть несохранённая копия пространства. Повторите поиск после синхронизации.')
    }
    const before = current.current
    if (!active.current || !before || before.dirty || !sameJson(before.data, expected)) throw new Error('Данные изменились. Повторите поиск.')
    change(() => updated)
    const result = await settle()
    if (result !== 'saved') throw new Error('Очистка пока не синхронизирована. Резервная копия сохранена на устройстве.')
    const actual = current.current?.data
    const changed = updated.pages.filter((page, index) => page !== expected.pages[index])
    if (!actual || changed.some(page => !sameJson(actual.pages.find(item => item.id === page.id), page))) {
      throw new Error('Есть параллельные изменения страниц. Проверьте результат повторным поиском. Резервная копия сохранена.')
    }
  }

  async function retry(deviceOnly = false) {
    const snapshot = current.current
    if (!snapshot) return initialize()
    if (!await localWrite.current) {
      if (current.current === snapshot && !await persist(snapshot)) return
      setError('')
      if (local) setStatus('local')
    }
    if (!local && !deviceOnly) await sync(true)
  }

  useEffect(() => {
    if (local) return
    let timer: number | undefined
    const queue = (focus = false, flush = false) => {
      window.clearTimeout(timer)
      if (pending.current || !navigator.onLine) return
      if (!current.current) {
        if (status === 'error' || status === 'offline') timer = window.setTimeout(() => { void initialize() }, focus ? 0 : 15_000)
        return
      }
      const now = Date.now()
      const { dirtySince, lastEditAt, lastStartAt, retryAt } = schedule.current
      if (flush && current.current.dirty && now >= retryAt) { void sync(); return }
      const due = nextSyncAt(now, dirtySince, lastEditAt, lastStartAt, retryAt, focus, document.hidden, flush)
      timer = window.setTimeout(() => { void sync() }, due - now)
    }
    const onFocus = () => queue(!document.hidden)
    const onVisibility = () => queue(!document.hidden, document.hidden)
    const onOnline = () => {
      schedule.current.retryAt = 0
      queue(true, true)
    }
    const onOffline = () => {
      window.clearTimeout(timer)
      setStatus('offline')
    }
    queue()
    window.addEventListener('focus', onFocus)
    window.addEventListener('online', onOnline)
    window.addEventListener('offline', onOffline)
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      window.clearTimeout(timer)
      window.removeEventListener('focus', onFocus)
      window.removeEventListener('online', onOnline)
      window.removeEventListener('offline', onOffline)
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [snapshot, sync, local, syncCycle, status, initialize])

  const readRecovery = useCallback(async () => {
    const history = await readLocal<RecoveryCopy[]>(STORE, recoveryKey + ':history')
    if (history?.length) return history
    const copy = await readLocal<Workspace>(STORE, recoveryKey)
    return copy ? [{ at: '', data: copy }] : []
  }, [recoveryKey])

  return { data: snapshot?.data, change, status, error, recovered, dismissRecovery: () => setRecovered(undefined),
    readRecovery, settle, retry, getPageHistory, applyPageHistory, repairImportArtifacts, currentWorkspace: () => current.current?.data }
}
