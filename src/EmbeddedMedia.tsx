import { DismissibleDialog } from './DismissibleDialog'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { ExternalLink, FileUp, Maximize, Minimize, RefreshCw, X } from 'lucide-react'
import { liveServices, liveServiceLink, type LiveService, mediaAddress, providerVideo } from './embeddedSources'
import { ResizeGrip } from './ResizeGrip'
import { useEmbedExpansion } from './useEmbedExpansion'
import { useAttachmentPreview } from './useAttachmentPreview'

export function ServiceLogo({ service, size = 23 }: { service: LiveService; size?: number }) {
  // Brand artwork: Simple Icons (CodePen 12.0.0, Miro), used to identify the integration.
  if (service === 'codepen') return <svg className="service-logo" width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
    <path d="M18.144 13.067v-2.134L16.55 12zm1.276 1.194a.628.628 0 01-.006.083l-.005.028-.011.053-.01.031c-.005.016-.01.031-.017.047l-.014.03a.78.78 0 01-.021.043l-.019.03a.57.57 0 01-.08.1l-.026.025a.602.602 0 01-.036.03l-.029.022-.01.008-6.782 4.522a.637.637 0 01-.708 0L4.864 14.79l-.01-.008a.599.599 0 01-.065-.052l-.026-.025-.032-.034-.021-.028a.588.588 0 01-.067-.11l-.014-.031a.644.644 0 01-.017-.047l-.01-.03c-.004-.018-.008-.036-.01-.054l-.006-.028a.628.628 0 01-.006-.083V9.739c0-.028.002-.055.006-.083l.005-.027.011-.054.01-.03a.574.574 0 01.12-.217l.031-.034.026-.025a.62.62 0 01.065-.052l.01-.008 6.782-4.521a.638.638 0 01.708 0l6.782 4.521.01.008.03.022.035.03c.01.008.017.016.026.025a.545.545 0 01.08.1l.019.03a.633.633 0 01.021.043l.014.03c.007.016.012.032.017.047l.01.031c.004.018.008.036.01.054l.006.027a.619.619 0 01.006.083zM12 0C5.373 0 0 5.372 0 12 0 18.627 5.373 24 12 24c6.628 0 12-5.372 12-12 0-6.627-5.372-12-12-12m0 10.492L9.745 12 12 13.51 14.255 12zm.638 4.124v2.975l4.996-3.33-2.232-1.493zm-6.272-.356l4.996 3.33v-2.974l-2.764-1.849zm11.268-4.52l-4.996-3.33v2.974l2.764 1.85zm-6.272-.356V6.41L6.366 9.74l2.232 1.493zm-5.506 1.549v2.134L7.45 12Z"/>
  </svg>
  if (service === 'miro') return <svg className="service-logo" width={size} height={size} viewBox="0 0 32 32" aria-hidden="true">
    <rect width="32" height="32" rx="6" fill="#FFD02F"/>
    <path fill="#050038" transform="translate(6 6) scale(.833333)" d="M17.392 0H13.9L17 4.808 10.444 0H6.949l3.102 6.3L3.494 0H0l3.05 8.131L0 24h3.494L10.05 6.985 6.949 24h3.494L17 5.494 13.899 24h3.493L24 3.672 17.392 0z"/>
  </svg>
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
