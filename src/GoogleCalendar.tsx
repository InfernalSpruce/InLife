import { DismissibleDialog } from './DismissibleDialog'
import { useLayoutEffect, useRef, useState } from 'react'
import { ExternalLink, Maximize, Minimize, RefreshCw, Settings2, X } from 'lucide-react'
import { GoogleProductIcon } from './GoogleProductIcon'
import { useEmbedExpansion } from './useEmbedExpansion'

const flags = new Set(['showTitle', 'showNav', 'showDate', 'showPrint', 'showTabs', 'showCalendars', 'showTz'])
const calendarId = /^[a-z0-9.!#$%&'*+/=?^_{}|~-]+@[a-z0-9.-]+$/i
const modes = { MONTH: 'Месяц', WEEK: 'Неделя', AGENDA: 'Расписание' } as const
type Mode = keyof typeof modes

export function calendarLink(input: string): URL | undefined {
  const value = input.trim()
  let address = value
  if (value.startsWith('<')) {
    if (value.length > 10_000) return
    const template = document.createElement('template')
    template.innerHTML = value
    const frames = template.content.querySelectorAll('iframe')
    if (frames.length !== 1) return
    address = frames[0].getAttribute('src') ?? ''
  }
  let link: URL
  try { link = new URL(address) } catch { return }
  if (link.protocol !== 'https:' || link.username || link.password || link.port
    || !['calendar.google.com', 'www.google.com'].includes(link.hostname) || link.pathname !== '/calendar/embed') return
  const ids = link.searchParams.getAll('src')
  if (!ids.length || ids.length > 12 || ids.some(id => id.length > 255 || !calendarId.test(id))) return
  const output = new URL('https://calendar.google.com/calendar/embed')
  for (const [parameter, item] of link.searchParams) {
    if (parameter === 'src' || parameter === 'ctz' && /^[a-z0-9_+\-/]{1,70}$/i.test(item)
      || parameter === 'color' && /^#[\da-f]{6}$/i.test(item) || flags.has(parameter) && /^[01]$/.test(item)
      || parameter === 'mode' && Object.hasOwn(modes, item)) output.searchParams.append(parameter, item)
  }
  return output
}

type Calendar = { url: string; name: string }

export function CalendarLinkDialog({ file, close, choose }: { file: Calendar; close: () => void; choose: (file: Calendar) => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [url, setUrl] = useState(file.url)
  const [name, setName] = useState(file.name)
  const [error, setError] = useState('')
  useLayoutEffect(() => { dialog.current?.showModal() }, [])
  return <DismissibleDialog ref={dialog} className="cloud-dialog drive-file-dialog" aria-label="Подключить Google Календарь"
    onCancel={event => { event.preventDefault(); close() }}>
    <div className="dialog-top">
      <h2>Google Календарь</h2>
      <button type="button" className="icon-button" aria-label="Закрыть" onClick={close}><X size={17}/></button>
    </div>
    <p className="share-note">В Google Календаре откройте настройки нужного календаря → «Интеграция календаря». Скопируйте код для вставки.</p>
    <form onSubmit={event => {
      event.preventDefault()
      const link = calendarLink(url)
      if (!link) { setError('Вставьте код встраивания или ссылку вида calendar.google.com/calendar/embed.'); return }
      choose({ name: name.trim(), url: link.href })
    }}>
      <label>Ссылка или код встраивания<textarea rows={3} required value={url}
        onChange={event => { setUrl(event.target.value); setError('') }}/></label>
      <label>Название блока<input value={name} maxLength={150} placeholder="Google Календарь" onChange={event => setName(event.target.value)}/></label>
      {error && <p className="error-text" role="alert">{error}</p>}
      <button className="button primary small" type="submit">{file.url ? 'Сохранить' : 'Встроить календарь'}</button>
    </form>
  </DismissibleDialog>
}

export function GoogleCalendar({ file, readOnly, publicView, update }: {
  file: Calendar; readOnly: boolean; publicView: boolean; update: (next: Calendar) => void
}) {
  const [settings, setSettings] = useState(false)
  const [mode, setMode] = useState<Mode>()
  const [version, reload] = useState(0)
  const { expanded, surface, toggle } = useEmbedExpansion()
  const source = calendarLink(file.url)
  const name = file.name.trim() || 'Google Календарь'
  if (publicView) return <p>Google Календарь доступен в личном пространстве.</p>
  if (readOnly) return source ? <a href={source.href}>{name}</a> : <span>{name}</span>
  const open = source?.href
  const selectedMode = mode ?? (source?.searchParams.get('mode') as Mode | undefined) ?? 'MONTH'
  if (source) source.searchParams.set('mode', selectedMode)
  return <div contentEditable={false} className="drive-document-block">
    <section ref={surface} className="drive-document external-surface" data-expanded={expanded} aria-label={name}>
      <div className="drive-document-toolbar" onPointerDown={event => {
        if (event.target instanceof Element && event.target.closest('button,a')) event.preventDefault()
      }}>
        <GoogleProductIcon app="calendar" />
        <strong title={name}>{name}</strong>
        {source && <>
          <select className="google-calendar-mode" aria-label="Вид Google Календаря" value={selectedMode} onChange={event => setMode(event.target.value as Mode)}>
            {Object.entries(modes).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
          </select>
          <button type="button" className="icon-button" aria-label={expanded ? 'Свернуть календарь' : 'Календарь во весь экран'} data-embed-expand onClick={toggle}>
            {expanded ? <Minimize size={16}/> : <Maximize size={16}/>}
          </button>
          <button type="button" className="icon-button" aria-label="Обновить Google Календарь" onClick={() => reload(value => value + 1)}><RefreshCw size={15}/></button>
          <a className="icon-button" href={open} target="_blank" rel="noopener noreferrer" aria-label="Открыть календарь в новой вкладке"><ExternalLink size={16}/></a>
        </>}
        <button type="button" className="icon-button" aria-label="Настроить Google Календарь" onClick={() => setSettings(true)}><Settings2 size={16}/></button>
      </div>
      {source ? <div className="drive-document-view google-calendar-view external-surface-body">
        <iframe key={version} title={name} src={source.href} loading="lazy" referrerPolicy="no-referrer"
          sandbox="allow-same-origin allow-scripts allow-forms allow-popups allow-popups-to-escape-sandbox allow-storage-access-by-user-activation"/>
      </div> : <button className="button secondary small drive-add-file" type="button" onClick={() => setSettings(true)}>Подключить календарь</button>}
    </section>
    {settings && <CalendarLinkDialog file={file} close={() => setSettings(false)} choose={next => {
      update(next)
      setMode(undefined)
      setSettings(false)
    }}/>}
  </div>
}
