import { DismissibleDialog } from './DismissibleDialog'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { ExternalLink, Maximize, Minimize, Pencil, RefreshCw, Settings2, X } from 'lucide-react'
import { driveLink, type DriveFile } from './driveLink'
import { chooseDriveFile, drivePickerConfigured, drivePreviewPdf, embeddedDriveBrowser, prepareDrivePicker } from './googleDrive'
import { ResizeGrip } from './ResizeGrip'
import { GoogleProductIcon } from './GoogleProductIcon'
import { useEmbedExpansion } from './useEmbedExpansion'

export function DriveFileDialog({ file, scope, close, choose }: { file: DriveFile; scope: string; close: () => void; choose: (value: DriveFile) => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [url, setUrl] = useState(file.url)
  const [name, setName] = useState(file.name)
  const [error, setError] = useState('')
  const [preparation, setPreparation] = useState<'loading' | 'ready' | 'failed'>('loading')
  const [attempt, retry] = useState(0)
  const active = useRef<AbortController | null>(null)
  const native = embeddedDriveBrowser()
  useLayoutEffect(() => {
    dialog.current?.showModal()
    return () => active.current?.abort()
  }, [])
  useEffect(() => {
    if (!drivePickerConfigured || native) return
    let cancelled = false
    void prepareDrivePicker().then(() => { if (!cancelled) setPreparation('ready') })
      .catch(() => { if (!cancelled) setPreparation('failed') })
    return () => { cancelled = true }
  }, [attempt, native])

  function browse() {
    if (active.current) return
    const controller = new AbortController()
    active.current = controller
    dialog.current?.close()
    function reopen(message = '') {
      if (controller.signal.aborted) return
      active.current = null
      setError(message)
      dialog.current?.showModal()
    }
    void chooseDriveFile(scope, controller.signal).then(result => {
      if (controller.signal.aborted) return
      if (result) choose(result)
      else reopen()
    }).catch(reason => reopen(reason instanceof Error ? reason.message : 'Не удалось выбрать файл.'))
  }
  return <DismissibleDialog ref={dialog} className="cloud-dialog drive-file-dialog" aria-label="Google Диск"
    onCancel={event => { event.preventDefault(); close() }}>
    <div className="dialog-top">
      <h2>Google Диск</h2>
      <button type="button" className="icon-button" aria-label="Закрыть" onClick={close}><X size={17}/></button>
    </div>
    {drivePickerConfigured && !native && <>
      {preparation === 'failed' ? <button className="button secondary" type="button" onClick={() => {
        setPreparation('loading')
        retry(number => number + 1)
      }}>Повторить подключение к Google</button> : <button className="button secondary" type="button"
        disabled={preparation !== 'ready'} onClick={browse}><GoogleProductIcon app="drive" size={17}/>
        {preparation === 'loading' ? 'Подключаем Google Диск…' : 'Выбрать файл на Google Диске'}
      </button>}
    </>}
    {native && drivePickerConfigured
      ? <p className="share-note">Выбор файла через Google доступен в обычном браузере. Здесь можно вставить ссылку.</p>
      : !drivePickerConfigured && <p className="share-note">Выбор файла после входа требует подключения Google Cloud. Пока можно вставить ссылку.</p>}
    <form onSubmit={event => {
      event.preventDefault()
      const link = driveLink(url)
      if (!link) { setError('Вставьте ссылку на отдельный файл с drive.google.com или docs.google.com.'); return }
      choose({ name: name.trim(), url: link.original, mimeType: link.mimeType || (link.original === file.url ? file.mimeType : '') })
    }}>
      <label>Ссылка на файл<input type="url" required value={url} placeholder="https://drive.google.com/…" onChange={event => {
        setUrl(event.target.value)
        setError('')
      }}/></label>
      <label>Название блока<input value={name} maxLength={150} placeholder="Документ Google Диска" onChange={event => setName(event.target.value)}/></label>
      <button className="button primary small" type="submit">{file.url ? 'Сохранить' : 'Встроить документ'}</button>
    </form>
    {error && <p className="error-text" role="alert">{error}</p>}
  </DismissibleDialog>
}

export type DriveBlockProps = DriveFile & { width: number; height: number }
const minWidth = 240
const minHeight = 220
const maxHeight = 1200

export function DriveDocument({ file, scope, readOnly, publicView, update }: {
  file: DriveBlockProps; scope: string; readOnly: boolean; publicView: boolean; update: (props: Partial<DriveBlockProps>) => void
}) {
  const source = driveLink(file.url)
  const name = file.name.trim() || 'Документ Google Диска'
  const wrapper = useRef<HTMLDivElement>(null)
  const [editorMode, setEditorMode] = useState(false)
  const { expanded, surface, toggle } = useEmbedExpansion()
  const [limit, setLimit] = useState(0)
  const [draftWidth, setDraftWidth] = useState<number>()
  const [draftHeight, setDraftHeight] = useState<number>()
  const [settings, setSettings] = useState(false)
  const [version, reload] = useState(0)
  const [preview, setPreview] = useState<{ key: string; url: string }>()
  const key = file.url + '/' + file.mimeType + '/' + version
  useLayoutEffect(() => {
    if (!wrapper.current || readOnly) return
    const node = wrapper.current
    const measure = () => setLimit(Math.floor(node.clientWidth))
    const observer = new ResizeObserver(measure)
    observer.observe(node)
    measure()
    return () => observer.disconnect()
  }, [readOnly])
  useEffect(() => {
    if (!file.url || readOnly || publicView || editorMode) return
    const controller = new AbortController()
    let objectUrl = ''
    void drivePreviewPdf(file, scope, controller.signal).catch(() => undefined).then(blob => {
      if (controller.signal.aborted) return
      if (blob) objectUrl = URL.createObjectURL(blob)
      setPreview({ key, url: objectUrl })
    })
    return () => {
      controller.abort()
      if (objectUrl) URL.revokeObjectURL(objectUrl)
    }
  }, [key, file.url, file.mimeType, scope, readOnly, publicView, editorMode])
  if (publicView) return <p className="drive-document-placeholder">Документ Google Диска доступен в личном пространстве.</p>
  if (readOnly) return source ? <a href={source.original}>{name}</a> : <span>{name}</span>
  const width = Math.min(draftWidth ?? (file.width || limit), limit || Infinity)
  const height = Math.min(maxHeight, Math.max(minHeight, draftHeight ?? (file.height || 460)))
  const isEditing = !!source?.hasEditor && editorMode
  const frame = isEditing ? source.original : preview?.key === key ? preview.url || source?.preview : undefined
  return <div ref={wrapper} className="drive-document-block" contentEditable={false}>
    <section ref={surface} className="drive-document external-surface" data-expanded={expanded} aria-label={name} style={{ width: width || '100%' }} data-resizing={draftWidth !== undefined || draftHeight !== undefined}>
      <header className="drive-document-toolbar" onPointerDown={event => {
        if (event.target instanceof Element && event.target.closest('button,a')) event.preventDefault()
      }}>
        <GoogleProductIcon app="drive" size={17}/>
        <strong title={name}>{source ? name : 'Google Диск'}</strong>
        {source && <>
          {source.hasEditor && <button type="button" className="icon-button" aria-pressed={isEditing}
            title="Редактор Google" aria-label="Редактор Google" onClick={() => { setPreview(undefined); setEditorMode(value => !value) }}><Pencil size={15}/></button>}
          <button type="button" className="icon-button" title={expanded ? 'Свернуть документ' : 'Документ во весь экран'}
            aria-label={expanded ? 'Свернуть документ' : 'Документ во весь экран'} data-embed-expand onClick={toggle}>
            {expanded ? <Minimize size={16}/> : <Maximize size={16}/>}
          </button>
          <button type="button" className="icon-button" title="Обновить документ" aria-label="Обновить документ" onClick={() => reload(value => value + 1)}><RefreshCw size={15}/></button>
          <a className="icon-button" href={source.original} target="_blank" rel="noopener noreferrer" title="Открыть в Google Диске" aria-label="Открыть в Google Диске"><ExternalLink size={16}/></a>
        </>}
        <button type="button" className="icon-button" title="Настроить документ Google Диска" aria-label="Настроить документ Google Диска"
          onClick={() => setSettings(true)}><Settings2 size={16}/></button>
      </header>
      {source ? <>
        {isEditing && <p className="external-editor-hint">Если редактор недоступен в блоке, <a href={source.original} target="_blank" rel="noopener noreferrer">откройте его в Google</a>.</p>}
        <div className="drive-document-view external-surface-body" style={{ height }}>
          {frame ? <iframe key={frame + version} title={name} src={frame} loading="lazy" referrerPolicy="no-referrer"
            sandbox={frame.startsWith('https:') ? 'allow-same-origin allow-scripts allow-forms allow-popups allow-popups-to-escape-sandbox allow-downloads allow-modals allow-storage-access-by-user-activation' : undefined}/>
            : <p role="status">Загружаем предпросмотр…</p>}
        </div>
        {!expanded && limit > minWidth && <ResizeGrip className="drive-width-grip" label="Ширина документа" size={width} min={minWidth} max={limit}
          onResize={setDraftWidth} onCommit={value => { setDraftWidth(undefined); update({ width: value }) }}/>}
        {!expanded && <ResizeGrip axis="y" className="drive-height-grip" label="Высота документа" size={height} min={minHeight} max={maxHeight}
          onResize={setDraftHeight} onCommit={value => { setDraftHeight(undefined); update({ height: value }) }}/>}
      </> : <button className="button secondary small drive-add-file" type="button" onClick={() => setSettings(true)}>Выбрать файл или вставить ссылку</button>}
    </section>
    {settings && <DriveFileDialog file={file} scope={scope} close={() => setSettings(false)} choose={value => {
      update(value)
      reload(number => number + 1)
      setSettings(false)
    }}/>}
  </div>
}
