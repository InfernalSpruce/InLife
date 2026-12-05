import { useEffect, useRef, useState } from 'react'
import { Archive, X } from 'lucide-react'
import type { Workspace } from './model'
import { exportBackup, inspectBackup, restoreBackup } from './workspaceBackup'

import { listRestoredCopies, type RestoredCopy } from './storage'

type SavePicker = (options: { suggestedName: string }) => Promise<{
  createWritable(): Promise<WritableStream<Uint8Array<ArrayBuffer>>>
}>

export function BackupDialog({ scope, workspace, close }: { scope: string; workspace: Workspace; close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const operation = useRef<AbortController | null>(null)
  const [preview, setPreview] = useState<Awaited<ReturnType<typeof inspectBackup>>>()
  const [copies, setCopies] = useState<RestoredCopy[]>([])
  const [busy, setBusy] = useState(false)
  const [progress, setProgress] = useState<{ done: number; total: number }>()
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')

  useEffect(() => {
    dialog.current?.showModal()
    let active = true
    void listRestoredCopies().then(items => { if (active) setCopies(items) }, () => {
      if (active) setError('Не удалось прочитать список локальных копий.')
    })
    return () => { active = false; operation.current?.abort() }
  }, [])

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
    let stream: WritableStream<Uint8Array<ArrayBuffer>> | undefined
    if (picker) {
      try {
        const handle = await picker.call(window, { suggestedName: name })
        signal.throwIfAborted()
        stream = await handle.createWritable()
      } catch (cause) {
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
    const archive = await exportBackup(workspace, scope, writer, (done, total) => setProgress({ done, total }), signal)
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

  return <dialog ref={dialog} onClose={close} className="cloud-dialog backup-dialog" aria-labelledby="backup-title"
    onCancel={event => { if (busy) event.preventDefault() }}>
    <div className="dialog-top">
      <div className="dialog-icon"><Archive size={22} aria-hidden="true" /></div>
      <button type="button" className="icon-button" disabled={busy} aria-label="Закрыть" onClick={() => dialog.current?.close()}><X size={20} /></button>
    </div>
    <h2 id="backup-title">Резервная копия</h2>
    <p>ZIP включает страницы, корзину, базы данных и загруженные в «InLife» файлы. Материалы с внешних сайтов сохраняются как ссылки.</p>
    <button type="button" className="button primary small" disabled={busy} onClick={() => void run(download)}>Скачать ZIP</button>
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
  </dialog>
}
