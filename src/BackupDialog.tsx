import { DismissibleDialog } from './DismissibleDialog'
import { useEffect, useRef, useState } from 'react'
import { Archive, FolderOpen, X } from 'lucide-react'
import type { Workspace } from './model'
import { exportBackup, inspectBackup, restoreBackup } from './workspaceBackup'

import { isLocalScope, listRestoredCopies, openLocalRecoveryCopy, readBackupWorkspace, readLocal, writeLocal, type RestoredCopy } from './storage'
import type { RecoveryCopy } from './workspaceRecovery'
import { workspaceKey } from './spaces'

type SavePicker = (options: { suggestedName: string }) => Promise<{
  createWritable(): Promise<WritableStream<Uint8Array<ArrayBuffer>>>
}>
type BackupFolder = FileSystemDirectoryHandle & {
  requestPermission: (options: { mode: 'readwrite' }) => Promise<PermissionState>
  values: () => AsyncIterable<FileSystemHandle>
}
type BackupSettings = { folder: BackupFolder; prefix: string; keep: number }
const backupId = /^[a-f0-9-]{36}$/

export function BackupDialog({ scope, spaceId, currentWorkspace, close, readRecovery, settle }: {
  scope: string; spaceId: string; currentWorkspace: () => Workspace | undefined; close: () => void
  readRecovery: () => Promise<RecoveryCopy[]>; settle: () => Promise<boolean>
}) {
  const directoryPicker = (window as Window & { showDirectoryPicker?: (options: { mode: 'readwrite' }) => Promise<BackupFolder> }).showDirectoryPicker
  const dialog = useRef<HTMLDialogElement>(null)
  const operation = useRef<AbortController | null>(null)
  const [preview, setPreview] = useState<Awaited<ReturnType<typeof inspectBackup>>>()
  const [copies, setCopies] = useState<RestoredCopy[]>([])
  const [recovery, setRecovery] = useState<RecoveryCopy[]>([])
  const [busy, setBusy] = useState(false)
  const [progress, setProgress] = useState<{ done: number; total: number }>()
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')
  const [settings, setSettings] = useState<BackupSettings>()
  const [keep, setKeep] = useState('5')
  const [loadedSettings, setLoadedSettings] = useState(false)
  const workspaceId = workspaceKey(scope, spaceId)
  const settingsKey = 'inlife:backup-folder:' + workspaceId

  useEffect(() => {
    dialog.current?.showModal()
    let active = true
    void listRestoredCopies().then(items => { if (active) setCopies(items) }, () => {
      if (active) setError('Не удалось прочитать список локальных копий.')
    })
    return () => { active = false; operation.current?.abort() }
  }, [])
  useEffect(() => {
    let active = true
    void readLocal<BackupSettings>('workspaces', settingsKey).then(saved => {
      if (active && saved && backupId.test(saved.prefix)) { setSettings(saved); setKeep(String(saved.keep)) }
    }, () => { if (active) setError('Не удалось открыть настройки папки копий.') })
      .finally(() => { if (active) setLoadedSettings(true) })
    return () => { active = false }
  }, [settingsKey])

  useEffect(() => {
    if (!isLocalScope(scope)) return
    let active = true
    void readRecovery().then(items => { if (active) setRecovery(items) }, () => {
      if (active) setError('Не удалось прочитать список сохранённых черновиков.')
    })
    return () => { active = false }
  }, [readRecovery, scope])

  async function run(action: (signal: AbortSignal) => Promise<void>) {
    if (operation.current) return
    const controller = new AbortController()
    operation.current = controller
    setBusy(true)
    setProgress(undefined)
    setNotice('')
    setError('')
    try {
      await action(controller.signal)
    } catch (cause) {
      if (controller.signal.aborted) setNotice('Операция отменена.')
      else if (!(cause instanceof DOMException && cause.name === 'AbortError')) {
        const message = cause && typeof cause === 'object' && 'message' in cause ? String(cause.message) : 'Неизвестная ошибка.'
        setError(message)
      }
    } finally {
      operation.current = null
      setBusy(false)
    }
  }

  async function download(signal: AbortSignal) {
    const name = 'listva-' + new Date().toISOString().slice(0, 10) + '.zip'
    const picker = (window as Window & { showSaveFilePicker?: SavePicker }).showSaveFilePicker
    const chunks: Uint8Array<ArrayBuffer>[] = []
    let size = 0
    let handle: Awaited<ReturnType<SavePicker>> | undefined
    if (picker) {
      try { handle = await picker.call(window, { suggestedName: name }) }
      catch (cause) {
        if (!(cause instanceof DOMException && cause.name === 'SecurityError')) throw cause
      }
    }
    const source = await readBackupWorkspace(scope, workspaceId, currentWorkspace, settle, signal)
    let stream: WritableStream<Uint8Array<ArrayBuffer>> | undefined
    if (handle) {
      try { stream = await handle.createWritable() }
      catch (cause) {
        if (!(cause instanceof DOMException && cause.name === 'SecurityError')) throw cause
      }
    }
    const writer = (stream ?? new WritableStream<Uint8Array<ArrayBuffer>>({
      write(bytes) {
        size += bytes.length
        if (size > 512 * 1024 * 1024) throw new Error('В этом браузере скачивание ограничено 512 МБ. Для больших копий откройте «InLife» в настольном Chrome или Edge.')
        chunks.push(bytes)
      },
      abort() { chunks.length = 0 },
    })).getWriter()
    const archive = await exportBackup(source, scope, writer, (done, total) => setProgress({ done, total }), signal)
    if (!stream) {
      const url = URL.createObjectURL(new Blob(chunks, { type: 'application/zip' }))
      const link = document.createElement('a')
      link.href = url
      link.download = name
      link.click()
      setTimeout(() => URL.revokeObjectURL(url), 30_000)
    }
    setNotice('Копия готова. Файлов в архиве: ' + archive.attachments.length + '.')
  }

  async function chooseFolder(signal: AbortSignal) {
    if (!directoryPicker) return
    const folder = await directoryPicker.call(window, { mode: 'readwrite' })
    signal.throwIfAborted()
    const next = { folder, prefix: settings?.prefix ?? crypto.randomUUID(), keep: Number(keep) }
    await writeLocal('workspaces', settingsKey, next)
    setSettings(next)
  }

  async function saveToFolder(signal: AbortSignal) {
    if (!settings) return
    const { folder, prefix } = settings
    if (await folder.requestPermission({ mode: 'readwrite' }) !== 'granted')
      throw new Error('Разрешите InLife записывать файлы в папку копий.')
    signal.throwIfAborted()
    const next = { ...settings, keep: Number(keep) }
    await writeLocal('workspaces', settingsKey, next)
    setSettings(next)
    const stem = 'InLife-' + prefix + '-'
    const save = async () => {
      const source = await readBackupWorkspace(scope, workspaceId, currentWorkspace, settle, signal)
      const name = stem + new Date().toISOString().replace(/[:.]/g, '-') + '-' + crypto.randomUUID() + '.zip'
      const handle = await folder.getFileHandle(name, { create: true })
      try {
        signal.throwIfAborted()
        const writer = (await handle.createWritable()).getWriter()
        await exportBackup(source, scope, writer, (done, total) => setProgress({ done, total }), signal)
      } catch (error) {
        await folder.removeEntry(name).catch(() => undefined)
        throw error
      }
      setNotice('Копия сохранена в папке «' + folder.name + '».')
      if (signal.aborted) return
      try {
        const previous: string[] = []
        const managed = /^\d{4}(?:-\d{2}){2}T\d{2}(?:-\d{2}){2}-\d{3}Z-[a-f0-9-]{36}\.zip$/
        for await (const entry of folder.values()) {
          if (entry.kind === 'file' && entry.name !== name && entry.name.startsWith(stem) &&
            managed.test(entry.name.slice(stem.length))) previous.push(entry.name)
        }
        previous.sort().reverse()
        for (const file of previous.slice(next.keep - 1)) {
          if (signal.aborted) return
          await folder.removeEntry(file)
        }
      } catch {
        setNotice('Копия сохранена. Не удалось завершить очистку старых архивов.')
      }
    }
    if (navigator.locks) await navigator.locks.request(stem, { signal }, save)
    else await save()
  }

  const keepValid = /^\d+$/.test(keep) && Number(keep) >= 1 && Number(keep) <= 100

  return <DismissibleDialog ref={dialog} onClose={close} className="cloud-dialog backup-dialog" aria-labelledby="backup-title"
    onCancel={event => { if (busy) event.preventDefault() }}>
    <div className="dialog-top">
      <div className="dialog-title"><div className="dialog-icon"><Archive size={19} aria-hidden="true" /></div><h2 id="backup-title">Резервная копия</h2></div>
      <button type="button" className="icon-button" disabled={busy} aria-label="Закрыть" onClick={() => dialog.current?.close()}><X size={20} /></button>
    </div>
    <p>ZIP включает страницы, корзину, базы данных и загруженные в «InLife» файлы. Материалы с внешних сайтов сохраняются как ссылки.</p>
    <div className="cloud-actions">
      {settings && directoryPicker && <button type="button" className="button primary small" disabled={busy || !keepValid}
        onClick={() => void run(saveToFolder)}>Сохранить в папку</button>}
      <button type="button" className={'button small ' + (settings ? 'secondary' : 'primary')} disabled={busy}
        onClick={() => void run(download)}>Скачать ZIP</button>
    </div>
    {directoryPicker && <section className="backup-inspection" aria-label="Хранение на устройстве">
      <strong>Хранение на устройстве</strong>
      <div className="backup-folder-settings">
        <span title={settings?.folder.name}>{settings?.folder.name ?? 'Папка не выбрана'}</span>
        <button type="button" className="button secondary small" disabled={busy || !loadedSettings || !keepValid} onClick={() => void run(chooseFolder)}>
          <FolderOpen size={16}/> {settings ? 'Сменить папку' : 'Выбрать папку'}
        </button>
        <label htmlFor="backup-keep">Хранить последних копий</label>
        <input id="backup-keep" type="number" min={1} max={100} step={1} value={keep} disabled={busy || !loadedSettings}
          onChange={event => setKeep(event.target.value)} onBlur={() => {
            if (!settings || !keepValid || settings.keep === Number(keep)) return
            const next = { ...settings, keep: Number(keep) }
            void writeLocal('workspaces', settingsKey, next).then(() => setSettings(next), () => setError('Лимит копий не удалось сохранить.'))
          }}/>
      </div>
      <p>Лимит от 1 до 100. После успешного сохранения лишние архивы этого пространства удаляются из выбранной папки.</p>
    </section>}
    {!directoryPicker && <p>Этот браузер управляет папкой загрузок. Для сохранения в выбранную папку с лимитом копий открой InLife в Chrome или Edge на компьютере.</p>}
    <section className="backup-inspection" aria-label="Проверка архива">
      <label htmlFor="backup-file">Выбрать резервную копию ZIP</label>
      <input id="backup-file" type="file" accept=".zip,application/zip" disabled={busy} onChange={event => {
        const file = event.currentTarget.files?.[0]
        event.currentTarget.value = ''
        if (!file) return
        setPreview(undefined)
        void run(async signal => setPreview(await inspectBackup(file, signal)))
      }} />
      {preview && <div className="backup-preview">
        <p role="status">Страниц: {preview.metadata.pages} · баз: {preview.metadata.databases} · записей: {preview.metadata.records} · вложений: {preview.metadata.attachments.length}</p>
        <p>Копия сохранится отдельно в этом браузере. Её можно открыть и редактировать.</p>
        <button type="button" className="button secondary small" disabled={busy} onClick={() => void run(async signal => {
          const copy = await restoreBackup(preview, (done, total) => setProgress({ done, total }), signal)
          setCopies(items => [copy, ...items])
          setPreview(undefined)
          setNotice('Локальная копия готова.')
        })}>Восстановить отдельную копию</button>
      </div>}
    </section>
    {recovery.length > 0 && <section className="backup-inspection" aria-label="Конфликтующие локальные правки">
      <strong>Конфликтующие локальные правки</strong>
      <p>Оригинал не изменится. Черновик откроется как отдельная копия.</p>
      <ul className="backup-copies">{recovery.map((draft, index) => ({ draft, index })).reverse().map(({ draft, index }) => {
        const date = new Date(draft.at)
        const label = Number.isFinite(date.getTime()) ? date.toLocaleString('ru', { dateStyle: 'short', timeStyle: 'short' }) : 'Без даты'
        return <li key={index}><span>{label} · {draft.data.pages.length} стр.</span>{' '}
          <button type="button" className="button secondary small" disabled={busy} onClick={() => void run(async signal => {
            if (!await settle()) throw new Error('Сначала нужно сохранить текущие правки.')
            const copy = await openLocalRecoveryCopy(JSON.stringify([workspaceId, draft.at, index]), draft, signal)
            signal.throwIfAborted()
            location.assign(location.pathname + '?copy=' + copy.id)
          })}>Открыть черновик</button></li>
      })}</ul>
    </section>}
    {copies.length > 0 && <section className="backup-inspection" aria-label="Локальные копии">
      <strong>Локальные копии</strong>
      <ul className="backup-copies">{copies.map(copy => <li key={copy.id}>
        <a href={location.pathname + '?copy=' + copy.id} target="_blank" rel="noopener">
          Копия от {new Date(copy.createdAt).toLocaleString('ru', { dateStyle: 'short', timeStyle: 'short' })} · {copy.pages} стр.
        </a>
      </li>)}</ul>
    </section>}
    {busy && <div role="status" className="backup-progress">
      {progress ? 'Сохранено вложений: ' + progress.done + ' из ' + progress.total : 'Подготовка…'}
      {progress?.total ? <progress value={progress.done} max={progress.total} aria-label="Сохранение вложений" /> : null}
      <button type="button" className="button secondary small" onClick={() => operation.current?.abort()}>Отменить операцию</button>
    </div>}
    {notice && <p role="status">{notice}</p>}
    {error && <p role="alert" className="error-text">{error}</p>}
  </DismissibleDialog>
}
