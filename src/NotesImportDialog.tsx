import { DismissibleDialog } from './DismissibleDialog'
import { useLayoutEffect, useRef, useState } from 'react'
import { Upload, X } from 'lucide-react'
import type { Workspace } from './model'

export function NotesImportDialog({ scope, close, merge }: {
  scope: string; close: () => void; merge: (data: Workspace, page: string, missing: number) => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [files, setFiles] = useState<File[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  useLayoutEffect(() => { dialog.current?.showModal() }, [])
  return <DismissibleDialog className="cloud-dialog page-export-dialog" aria-label="Импорт Markdown и CSV" ref={dialog}
    onCancel={event => { event.preventDefault(); if (!busy) close() }}>
    <div className="dialog-top"><h2>Импорт Markdown и CSV</h2>
      <button type="button" className="icon-button" disabled={busy} aria-label="Закрыть" onClick={close}><X size={17}/></button>
    </div>
    <p>Markdown откроется как страницы, CSV — как базы данных. Для импорта с изображениями выберите ZIP с исходной структурой папок.</p>
    <form onSubmit={async event => {
      event.preventDefault()
      if (!files.length || busy) return
      setBusy(true)
      setError('')
      try {
        const { importNotes } = await import('./notesExchange')
        const { model, first, missing } = await importNotes(files, scope)
        merge(model, first, missing)
        close()
      } catch (reason) { setError(reason instanceof Error ? reason.message : 'Не удалось импортировать файлы.') }
      finally { setBusy(false) }
    }}>
      <label>Документы и вложения<input type="file" multiple required aria-label="Документы и вложения"
        accept=".md,.markdown,.csv,.zip,image/*" disabled={busy}
        onChange={event => { setFiles(Array.from(event.target.files ?? [])); setError('') }}/></label>
      {error && <p role="alert" className="error-text">{error}</p>}
      <button type="submit" className="button primary small" disabled={!files.length || busy}>
        <Upload size={15}/> {busy ? 'Импортируем…' : 'Импортировать'}
      </button>
    </form>
  </DismissibleDialog>
}
