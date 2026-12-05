import { useEffect, useState } from 'react'
import { X } from 'lucide-react'
import { readBuildinArchive, uploadBuildinFiles, type BuildinArchive } from './buildinImport'

export function BuildinImport({ scope, ready, merge, close, signIn }: {
  scope: string
  ready: boolean
  merge: (archive: BuildinArchive) => void
  close: () => void
  signIn?: () => void
}) {
  const [dialog, setDialog] = useState<HTMLDialogElement | null>(null)
  useEffect(() => { if (dialog && !dialog.open) dialog.showModal() }, [dialog])
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  return <dialog ref={setDialog} className="cloud-dialog buildin-import" aria-labelledby="buildin-import-title"
    onClose={close} onCancel={event => { if (busy) event.preventDefault() }}>
    <div className="dialog-top">
      <h2 id="buildin-import-title">Импорт Buildin</h2>
      <button type="button" className="icon-button" disabled={busy} aria-label="Закрыть" onClick={() => dialog?.close()}>
        <X size={20} aria-hidden="true" />
      </button>
    </div>
    {scope === 'local' ? <>
      <p>{signIn ? 'Войдите в «InLife», чтобы загрузить архив в своё облачное пространство.' : 'Для импорта Buildin требуется облачная синхронизация.'}</p>
      {signIn && <button type="button" className="button primary" onClick={signIn}>Войти в «InLife»</button>}
    </> : !ready ? <p role="status">Открываем пространство…</p> : <form onSubmit={async event => {
      event.preventDefault()
      const inputs = new FormData(event.currentTarget)
      const file = inputs.get('archive')
      if (!(file instanceof File) || !file.size || busy) return
      setBusy(true)
      setError('')
      setMessage('Проверяем архив…')
      try {
        const imported = await readBuildinArchive(file)
        setMessage('Загружаем вложения…')
        await uploadBuildinFiles(scope, imported, (done, total) => setMessage('Загружено вложений: ' + done + ' из ' + total))
        merge(imported.archive)
        setMessage('В архиве: ' + imported.archive.pages.length + ' страниц, ' + imported.archive.databases.length
          + ' баз, ' + imported.archive.attachments.length + ' вложений. Дождитесь статуса «Синхронизировано».')
      } catch (reason) {
        setMessage('')
        setError(reason instanceof Error ? reason.message : 'Импорт не завершился.')
      } finally {
        setBusy(false)
      }
    }}>
      <label>Архив Buildin<input name="archive" type="file" accept=".zip,application/zip" disabled={busy} required /></label>
      <button className="button primary small" disabled={busy}>Импортировать</button>
      {message && <p role="status">{message}</p>}
      {error && <p role="alert" className="error-text">{error}</p>}
    </form>}
  </dialog>
}
