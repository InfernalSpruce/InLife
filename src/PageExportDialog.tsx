import { DismissibleDialog } from './DismissibleDialog'
import { useLayoutEffect, useRef, useState } from 'react'
import { Download, X } from 'lucide-react'
import type { ExportFormat } from './pageExport'
import type { ExportOptions } from './pageExportTasks'

const formats: [ExportFormat, string, string][] = [
  ['pdf', 'PDF', 'Листы A4'], ['docx', 'Word', 'Редактируемый документ'], ['png', 'PNG', 'Изображение страницы'], ['md', 'Markdown', 'Текст и вложения'],
]

export function PageExportDialog({ close, downloadData, running, start, blockCount, completeDatabase }: {
  close: () => void; downloadData?: () => void; blockCount?: number; completeDatabase?: boolean; running: boolean; start: (options: ExportOptions) => boolean
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [format, setFormat] = useState<ExportFormat>('pdf')
  const [descendants, setDescendants] = useState(false)
  const [current, setCurrent] = useState(true)
  const [folders, setFolders] = useState(false)
  useLayoutEffect(() => { dialog.current?.showModal() }, [])

  const title = blockCount ? (blockCount === 1 ? "Экспорт блока" : "Экспорт выделенных блоков") : "Экспорт страницы"
  return <DismissibleDialog ref={dialog} className="cloud-dialog page-export-dialog" aria-label={title}
    onCancel={event => { event.preventDefault(); close() }}>
    <div className="dialog-top"><h2>{title}</h2><button className="icon-button" type="button" aria-label="Закрыть" onClick={close}><X size={17}/></button></div>
    <div className="export-formats" role="group" aria-label="Формат файла">{formats.map(([id, name, description]) =>
      <button type="button" key={id} aria-pressed={id === format} onClick={() => setFormat(id)}>
        <strong>{name}</strong><small>{description}</small>
      </button>)}</div>
    {!blockCount && <label className="export-children"><input type="checkbox" checked={descendants}
      onChange={event => setDescendants(event.target.checked)}/> Включить вложенные страницы</label>}
    {format === 'md' && descendants && <label className="export-children"><input type="checkbox" checked={folders}
      onChange={event => setFolders(event.target.checked)}/> Создать папки для подстраниц</label>}
    {!completeDatabase && <label className="export-children"><input type="checkbox" checked={current}
      onChange={event => setCurrent(event.target.checked)}/> Сохранить в текущем виде</label>}
    <p className="share-note">{completeDatabase ? 'В экспорт войдут все записи базы, их свойства и содержимое страниц.' : current ? 'Сохраняются раскрытые блоки, активные виды и показанные записи.'
      : 'Экспортируются раскрытые блоки и полное содержимое баз.'}</p>
    {(format === 'png' || format === 'md') && <p className="share-note">Несколько файлов скачиваются одним ZIP-архивом.</p>}
    {running && <p className="share-note" role="status">Другой файл уже готовится. Его статус виден в меню «Экспорты».</p>}
    <button className="button primary small" disabled={running} type="button" onClick={() => {
      if (start({ format, descendants, current, folders: format === 'md' && descendants && folders })) close()
    }}><Download size={15}/> Начать экспорт</button>
    {downloadData && <button className="button ghost small" type="button" onClick={downloadData}>Данные страницы (.json)</button>}
  </DismissibleDialog>
}
