import { DismissibleDialog } from './DismissibleDialog'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Code, LayoutGrid, ExternalLink, FileUp, Maximize, Minimize, RefreshCw, X } from 'lucide-react'
import { liveServices, liveServiceLink, type LiveService, mediaAddress, providerVideo } from './embeddedSources'
import { ResizeGrip } from './ResizeGrip'
import { useEmbedExpansion } from './useEmbedExpansion'
import { useAttachmentPreview } from './useAttachmentPreview'

export function ServiceLogo({ service, size = 23 }: { service: LiveService; size?: number }) {
  if (service === 'codepen') return <Code size={size} aria-hidden="true"/>
  if (service === 'miro') return <LayoutGrid size={size} aria-hidden="true"/>
  return <img className="service-logo" src={'/' + service + '-brand.svg'} width={size} height={size} alt="" draggable={false}/>
}

export function LiveEmbed({ service, url, name, readOnly }: {
  service: LiveService; url: string; name: string; readOnly: boolean
}) {
  const { expanded, surface, toggle } = useEmbedExpansion()
  const [version, reload] = useState(0)
  const [loadedAddress, setLoadedAddress] = useState('')
  const optIn = service === 'codepen' || service === 'miro'
  const source = liveServiceLink(service, url)
  const title = name.trim() || liveServices[service].name
  if (!source) return <span className="external-editor-hint">Укажите ссылку в настройках блока</span>
  if (readOnly) return <a href={source.original}>{title}</a>
  return <div className="drive-document-block" contentEditable={false}>
    <section ref={surface} className="drive-document external-surface" data-expanded={expanded} aria-label={title}>
      <div className="drive-document-toolbar" onPointerDown={event => {
        if (event.target instanceof Element && event.target.closest('button,a')) event.preventDefault()
      }}>
        <ServiceLogo service={service} size={17}/><strong title={title}>{title}</strong>
        <button type="button" className="icon-button" disabled={optIn && loadedAddress !== url} aria-label="Обновить содержимое" onClick={() => reload(value => value + 1)}><RefreshCw size={15}/></button>
        <button type="button" className="icon-button" aria-label={expanded ? 'Свернуть' : 'Во весь экран'} data-embed-expand onClick={toggle}>
          {expanded ? <Minimize size={16}/> : <Maximize size={16}/>}
        </button>
        <a className="icon-button" href={source.original} target="_blank" rel="noopener noreferrer" aria-label={'Открыть в ' + liveServices[service].name}><ExternalLink size={16}/></a>
      </div>
      <div className="drive-document-view live-service-view external-surface-body" data-service={service}>
        {optIn && loadedAddress !== url ? <div className="external-editor-hint">
          <button type="button" className="button secondary small" onPointerDown={event => event.preventDefault()} onClick={event => { event.stopPropagation(); setLoadedAddress(url) }}>Загрузить {liveServices[service].name}</button>
          <p>Потребуется подключение к интернету. Доступ зависит от настроек сервиса.</p>
        </div> : <iframe key={version} title={title} src={source.iframe} loading="lazy" referrerPolicy="strict-origin-when-cross-origin"
          allow="encrypted-media; fullscreen; picture-in-picture" allowFullScreen
          sandbox={optIn ? "allow-same-origin allow-scripts" : "allow-same-origin allow-scripts allow-forms allow-popups allow-popups-to-escape-sandbox allow-storage-access-by-user-activation"}/>}
      </div>
    </section>
  </div>
}

export function LinkedVideo({ source, original, caption, name, width, showPreview, readOnly, resize }: {
  source: NonNullable<ReturnType<typeof providerVideo>>; original: string; caption: string; name: string;
  width: number; showPreview: boolean; readOnly: boolean; resize?: (width: number) => void
}) {
  const title = name || ('Видео ' + source.label)
  const frame = useRef<HTMLElement>(null)
  const [dragWidth, setDragWidth] = useState<number>()
  const [measured, setMeasured] = useState(0)
  useEffect(() => {
    const element = frame.current
    if (!element || !resize) return
    const observer = new ResizeObserver(([entry]) => setMeasured(Math.round(entry.contentRect.width)))
    observer.observe(element)
    return () => observer.disconnect()
  }, [!!resize])
  const previewWidth = dragWidth ?? (width || undefined)
  return <figure ref={frame} className="linked-video" style={{ width: previewWidth }} contentEditable={false}>
    {resize && showPreview && <ResizeGrip className="linked-video-resize" label="Ширина видео" size={dragWidth ?? (measured || width || 640)}
      min={120} max={1600} onResize={setDragWidth} onCommit={value => {
        setDragWidth(undefined)
        resize(value)
      }}/>}
    {showPreview && !readOnly && <iframe title={title} src={source.iframe} loading="lazy"
      referrerPolicy="strict-origin-when-cross-origin" allow="encrypted-media; fullscreen; picture-in-picture"
      allowFullScreen sandbox="allow-same-origin allow-scripts allow-presentation allow-popups allow-popups-to-escape-sandbox"/>}
    <figcaption>{caption && <span>{caption}</span>}
      <a href={original} target="_blank" rel="noopener noreferrer"><ExternalLink size={13}/> {showPreview && !readOnly ? 'Открыть на ' + source.label : title}</a>
    </figcaption>
  </figure>
}

export function AttachmentPlayback({ scope, source, kind, width, name }: {
  scope: string; source: string; kind: 'audio' | 'video'; width?: number; name: string
}) {
  const { preview, onError } = useAttachmentPreview(scope, source)
  if (preview.status === 'error') return <span role="status">Не удалось загрузить {kind === 'audio' ? 'аудио' : 'видео'}.</span>
  const url = preview.status === 'ready' ? preview.url : undefined
  const Player = kind
  return <Player src={url} controls contentEditable={false} draggable={false} aria-label={name || (kind === 'audio' ? 'Аудио' : 'Видео')}
    className={kind === 'audio' ? 'bn-audio' : 'bn-visual-media'} width={width || undefined}
    onError={() => { if (url) onError(url) }}/>
}

function oneDriveAddress(value: string) {
  if (!value.trim().startsWith('<')) return value
  const template = document.createElement('template')
  template.innerHTML = value
  const frames = template.content.querySelectorAll('iframe')
  return frames.length === 1 ? frames[0].getAttribute('src') ?? '' : ''
}

type MediaKind = 'image' | 'video' | 'audio' | 'file' | 'embed'
const accepts: Record<MediaKind, string | undefined> = { image: 'image/*', video: 'video/*', audio: 'audio/*', file: undefined, embed: undefined }

export function MediaSourceDialog({ url, name, kind, service, upload, save, close }: {
  url: string; name?: string; kind: MediaKind; service?: LiveService;
  upload?: (file: File) => Promise<string>; save: (url: string, name?: string) => void; close: () => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const [address, setAddress] = useState(url)
  const [label, setLabel] = useState(name ?? '')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const present = useRef(false)
  useLayoutEffect(() => {
    present.current = true
    dialog.current?.showModal()
    return () => { present.current = false }
  }, [])

  async function replaceFile(file: File) {
    if (!upload) return
    setBusy(true)
    setError('')
    try {
      const result = await upload(file)
      if (present.current) save(result, file.name)
    } catch (error) {
      if (present.current) setError(error instanceof Error ? error.message : 'Не удалось загрузить файл.')
    } finally { if (present.current) setBusy(false) }
  }
  const header = service ? liveServices[service].name : 'Изменить источник'
  return <DismissibleDialog ref={dialog} className="cloud-dialog drive-file-dialog media-source-dialog" aria-label={header}
    onCancel={event => { event.preventDefault(); if (!busy) close() }}>
    <div className="dialog-top">
      <h2>{header}</h2><button type="button" className="icon-button" disabled={busy} aria-label="Закрыть" onClick={close}><X size={17}/></button>
    </div>
    {service && <p className="share-note">{liveServices[service].hint}</p>}
    <form onSubmit={event => {
      event.preventDefault()
      const next = service ? liveServiceLink(service, service === 'onedrive' ? oneDriveAddress(address) : address)?.original : mediaAddress(address)
      if (!next) { setError(service ? 'Проверьте ссылку и её тип.' : 'Введите HTTP- или HTTPS-ссылку на файл.'); return }
      save(next, service ? label.trim() : undefined)
    }}>
      <label>Ссылка<input aria-label="Адрес источника" type="text" inputMode="url" required maxLength={service === 'onedrive' ? 6000 : 2048} value={address}
        disabled={busy} onChange={event => { setAddress(event.target.value); setError('') }}/></label>
      {kind === 'video' && <p className="share-note">Поддерживаются ссылки на YouTube, RUTUBE, Vimeo и прямые ссылки на видеофайлы.</p>}
      {service && <label>Название<input value={label} maxLength={120} onChange={event => setLabel(event.target.value)}/></label>}
      {error && <p className="error-text" role="alert">{error}</p>}
      <div className="media-source-actions">
        {upload && <><input ref={input} type="file" hidden accept={accepts[kind]} onChange={event => {
          const file = event.target.files?.[0]
          event.target.value = ''
          if (file) void replaceFile(file)
        }}/><button type="button" className="button secondary small" disabled={busy} onClick={() => input.current?.click()}><FileUp size={15}/> Загрузить с устройства</button></>}
        <button type="submit" className="button primary small" disabled={busy || !address.trim()}>{busy ? 'Загрузка…' : url ? 'Сохранить' : 'Встроить'}</button>
      </div>
    </form>
  </DismissibleDialog>
}

export function MediaSizeDialog({ width, save, close }: {
  width?: number; save: (width: number) => void; close: () => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [draft, setDraft] = useState(String(width || ''))
  useLayoutEffect(() => { dialog.current?.showModal() }, [])
  return <DismissibleDialog ref={dialog} className="cloud-dialog media-size-dialog" aria-label="Размер на странице"
    onCancel={event => { event.preventDefault(); close() }}>
    <div className="dialog-top">
      <h2>Размер на странице</h2><button type="button" className="icon-button" aria-label="Закрыть" onClick={close}><X size={17}/></button>
    </div>
    <form onSubmit={event => { event.preventDefault(); save(Number(draft)) }}>
      <label>Ширина, px<input type="number" step={1} min={80} max={1600} value={draft} placeholder="Автоматически"
        onChange={event => setDraft(event.target.value)} />
      </label>
      <div className="media-source-actions">
        <button type="button" className="button ghost small" onClick={() => save(0)}>Автоматически</button>
        <button type="submit" className="button primary small">Применить</button>
      </div>
    </form>
  </DismissibleDialog>
}
