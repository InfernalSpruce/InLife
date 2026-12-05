import { createContext, useContext, useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { CircleAlert, Download, FileCheck, LoaderCircle, X } from 'lucide-react'
import { useAnchoredPopover } from './useAnchoredPopover'
import type { ExportFormat } from './pageExport'

export type ExportOptions = { format: ExportFormat; descendants: boolean; current: boolean; folders: boolean }
export type ExportProgress = { page: number; total: number }
type ExportFile = { name: string; blob: Blob; unavailable: number }
type ExportTask = { id: string; title: string; format: ExportFormat }
type Running = ExportTask & { progress?: ExportProgress }
type Finished = ExportTask & { file?: ExportFile }
type Work = (signal: AbortSignal, report: (progress: ExportProgress) => void) => Promise<ExportFile>
type Exports = {
  start: (title: string, format: ExportFormat, work: Work) => boolean
  running?: Running
  finished: Finished[]
  unread: boolean
  markRead: () => void
  clear: () => void
}

const ExportContext = createContext<Exports | null>(null)
export function usePageExports() { return useContext(ExportContext)! }

function saveFile(file: ExportFile) {
  const url = URL.createObjectURL(file.blob)
  const link = document.createElement('a')
  link.download = file.name
  link.href = url
  link.click()
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000)
}

function summary(job: Finished) {
  if (!job.file) return 'Не удалось подготовить экспорт'
  return job.file.unavailable ? 'Файл готов, часть вложений недоступна' : 'Экспорт готов'
}

export function PageExports({ children }: { children: ReactNode }) {
  const active = useRef<AbortController | null>(null)
  const [running, setRunning] = useState<Running>()
  const [finished, setFinished] = useState<Finished[]>([])
  const [notice, setNotice] = useState<Finished>()
  const [unread, setUnread] = useState(false)
  useEffect(() => () => active.current?.abort(), [])
  useEffect(() => {
    if (!notice?.file) return
    const id = window.setTimeout(() => setNotice(undefined), 12_000)
    return () => window.clearTimeout(id)
  }, [notice])
  function start(title: string, format: ExportFormat, work: Work) {
    if (active.current) return false
    const controller = new AbortController()
    const { signal } = controller
    active.current = controller
    const task = { id: crypto.randomUUID(), title, format }
    setRunning(task)
    async function run() {
      let file: ExportFile | undefined
      try {
        file = await work(signal, progress => {
          if (!signal.aborted) setRunning({ ...task, progress })
        })
      } catch {
        if (signal.aborted) return
      } finally {
        if (active.current === controller) active.current = null
      }
      if (signal.aborted) return
      const result = { ...task, file }
      setRunning(undefined)
      setFinished(list => [result, ...list].slice(0, 5))
      setUnread(true)
      setNotice(result)
    }
    void run()
    return true
  }
  return <ExportContext.Provider value={{
    start, running, finished, unread, markRead: () => setUnread(false),
    clear: () => { setFinished([]); setUnread(false); setNotice(undefined) },
  }}>
    {children}
    {notice && <section className="export-notice" aria-label="Уведомление об экспорте">
      {notice.file ? <FileCheck size={19} aria-hidden="true"/> : <CircleAlert size={19} aria-hidden="true"/>}
      <div role={notice.file ? 'status' : 'alert'}><strong>{summary(notice)}</strong><small>{notice.title} · {notice.format.toUpperCase()}</small></div>
      {notice.file && <button className="button secondary small" type="button" onClick={() => {
        saveFile(notice.file!)
        setNotice(undefined)
      }}>Скачать</button>}
      <button className="icon-button" type="button" aria-label="Скрыть уведомление об экспорте" onClick={() => setNotice(undefined)}><X size={15}/></button>
    </section>}
  </ExportContext.Provider>
}

export function ExportIndicator() {
  const { running, finished, unread, markRead, clear } = usePageExports()
  const id = useId()
  const trigger = useRef<HTMLButtonElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  useAnchoredPopover(trigger, panel, 'end', true)
  if (!running && !finished.length) return null
  return <>
    <button ref={trigger} className="icon-button export-indicator" type="button" popoverTarget={id}
      data-unread={unread} aria-label={running ? 'Экспорты: подготовка файла' : 'Экспорты'} title={running ? 'Готовим файл экспорта' : 'Экспорты'}>
      {running ? <LoaderCircle className="export-spinner" size={18} aria-hidden="true"/> : <Download size={18} aria-hidden="true"/>}
    </button>
    <div ref={panel} id={id} className="popup export-popover" popover="auto" role="dialog" aria-labelledby={id + '-title'}
      onToggle={event => { if (event.newState === 'open') markRead() }}>
      <header className="share-heading">
        <h2 id={id + '-title'}>Экспорты</h2>
        <button className="icon-button" type="button" aria-label="Закрыть список экспортов" popoverTarget={id} popoverTargetAction="hide"><X size={16}/></button>
      </header>
      <ul className="export-jobs">
        {running && <li><LoaderCircle className="export-spinner" size={17} aria-hidden="true"/>
          <div><strong>{running.title}</strong><small>{running.format.toUpperCase()} · {running.progress
            ? 'Страница ' + running.progress.page + ' из ' + running.progress.total : 'Подготовка файла…'}</small></div>
          {running.progress && <progress aria-label="Ход экспорта" max={running.progress.total} value={running.progress.page - 1}/>}
        </li>}
        {finished.map(job => <li key={job.id}>
          {job.file ? <FileCheck size={17} aria-hidden="true"/> : <CircleAlert size={17} aria-hidden="true"/>}
          <div><strong>{job.title}</strong><small>{job.format.toUpperCase()} · {summary(job)}</small></div>
          {job.file && <button className="icon-button" type="button" aria-label={'Скачать «' + job.file.name + '»'} title="Скачать"
            onClick={() => saveFile(job.file!)}><Download size={16}/></button>}
        </li>)}
      </ul>
      {!!finished.length && <button className="button ghost small" type="button" onClick={() => {
        if (!running) panel.current?.hidePopover()
        clear()
      }}>Очистить завершённые</button>}
    </div>
  </>
}
