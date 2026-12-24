import { DismissibleDialog } from './DismissibleDialog'
import { useLayoutEffect, useRef, useState } from 'react'
import { Bookmark, ExternalLink, Globe2, LayoutTemplate, Link2, Settings2, X } from 'lucide-react'

export type BookmarkData = { url: string; title: string; description: string; image: string; style: string }
export const emptyBookmark: BookmarkData = { url: '', title: '', description: '', image: '', style: 'wide' }

export function bookmarkUrl(value: string) {
  try {
    const url = new URL(value.trim())
    return /^https?:$/.test(url.protocol) && !url.username && !url.password && url.href.length <= 2048 ? url : undefined
  } catch { return undefined }
}

export function previewImage(value: string) {
  const url = bookmarkUrl(value)
  if (url?.protocol !== 'https:' || !url.hostname.includes('.') || /^\d+[.\d]*$/.test(url.hostname) ||
    /\.(?:localhost|local|internal|test|invalid)$/.test(url.hostname)) return ''
  return url.href
}

export function BookmarkDialog({ value, pasted, save, keepLink, close, saveInline }: {
  value: BookmarkData; pasted?: boolean; save: (value: BookmarkData) => void; close: () => void; keepLink?: () => void; saveInline?: (url: string, label: string) => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [draft, setDraft] = useState(value)
  const [busy, setBusy] = useState(false)
  const inline = draft.style === 'inline' && !!saveInline
  const labelInput = useRef<HTMLInputElement>(null)
  useLayoutEffect(() => { if (inline) labelInput.current?.focus() }, [inline])
  const [error, setError] = useState('')
  const request = useRef<AbortController>(null)
  useLayoutEffect(() => {
    dialog.current?.showModal()
    return () => request.current?.abort()
  }, [])
  const patch = (change: Partial<BookmarkData>) => { setError(''); setDraft(current => ({ ...current, ...change })) }
  async function submit() {
    const url = bookmarkUrl(draft.url)
    if (!url) { setError('Введите ссылку, начинающуюся с https:// или http://.'); return }
    if (inline && saveInline) {
      if (!draft.title.trim()) { setError('Введите текст ссылки.'); return }
      saveInline(url.href, draft.title.trim())
      return
    }
    const image = previewImage(draft.image)
    if (draft.image.trim() && !image) { setError('Введите HTTPS-ссылку на изображение.'); return }
    const bookmark = { ...draft, url: url.href, title: draft.title.trim(), description: draft.description.trim(), image }
    if (!value.url || bookmarkUrl(value.url)?.href !== url.href || (!value.title && !value.image)) {
      request.current = new AbortController()
      const current = request.current
      setBusy(true)
      try {
        const response = await fetch('/api/bookmark-preview', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ url: url.href }), signal: AbortSignal.any([current.signal, AbortSignal.timeout(7200)]),
        })
        if (response.ok) {
          const preview = await response.json() as Partial<BookmarkData>
          bookmark.title ||= typeof preview.title === 'string' ? preview.title.slice(0, 180) : ''
          bookmark.description ||= typeof preview.description === 'string' ? preview.description.slice(0, 320) : ''
          bookmark.image ||= typeof preview.image === 'string' ? previewImage(preview.image) : ''
        }
      } catch {
        if (current.signal.aborted) return
      }
      if (current.signal.aborted) return
    }
    save(bookmark)
  }

  return <DismissibleDialog ref={dialog} className="cloud-dialog bookmark-dialog" aria-label="Веб-закладка"
    onCancel={event => { event.preventDefault(); close() }}>
    <form onSubmit={event => { event.preventDefault(); if (!busy) void submit() }}>
      <div className="dialog-heading"><h2><Bookmark size={18} aria-hidden="true"/> Веб-закладка</h2>
        <button type="button" className="icon-button" aria-label="Закрыть" onClick={close}><X size={17}/></button>
      </div>
      <label>Ссылка<input aria-label="Адрес закладки" type="url" required maxLength={2048} value={draft.url}
        disabled={busy} onChange={event => patch({ url: event.target.value })} /></label>
      <fieldset className={'bookmark-style' + (saveInline ? ' bookmark-style-inline' : '')}><legend>Оформление</legend>
        {[['wide', 'Широкая строка'], ['card', 'Карточка'], ...(saveInline ? [['inline', 'В тексте']] : [])].map(([style, label]) => <button key={style} type="button"
          className="button ghost small" aria-pressed={draft.style === style} disabled={busy} onClick={() => patch({ style })}>
          {style === 'inline' ? <Link2 size={15} aria-hidden="true"/> : <LayoutTemplate size={15} aria-hidden="true"/>} {label}</button>)}
      </fieldset>
      {inline ? <label>Текст ссылки<input ref={labelInput} required value={draft.title} maxLength={180} placeholder="Например, открыть материал"
        disabled={busy} onChange={event => patch({ title: event.target.value })}/></label> : <details className="bookmark-fields" open={value.title || value.image ? true : undefined}>
        <summary>Название и предпросмотр</summary>
        <label>Название<input value={draft.title} maxLength={180} disabled={busy} onChange={event => patch({ title: event.target.value })}/></label>
        <label>Описание<input value={draft.description} maxLength={320} disabled={busy} onChange={event => patch({ description: event.target.value })}/></label>
        <label>Изображение<input type="url" value={draft.image} maxLength={2048} disabled={busy} onChange={event => patch({ image: event.target.value })}/></label>
      </details>}
      {error && <p className="error" role="alert">{error}</p>}
      <div className="bookmark-actions">
        {pasted && <button className="button ghost small" type="button" disabled={busy} onClick={keepLink}>Оставить ссылкой</button>}
        <button type="submit" className="button primary small" disabled={busy}>
          {busy ? 'Загружаем предпросмотр…' : inline ? 'Вставить ссылку' : value.title || value.image ? 'Сохранить' : 'Добавить закладку'}
        </button>
      </div>
    </form>
  </DismissibleDialog>
}

export function WebBookmark({ value, readOnly, update }: { value: BookmarkData; readOnly: boolean; update: (value: BookmarkData) => void }) {
  const [editing, setEditing] = useState(false)
  const [brokenImage, setBrokenImage] = useState('')
  const url = bookmarkUrl(value.url)
  const image = previewImage(value.image)
  const style = value.style === 'card' ? 'card' : 'wide'
  return <div className="web-bookmark" data-bookmark-style={style} contentEditable={false}>
    {url ? <a className="bookmark-link" href={url.href} target="_blank" rel="noopener noreferrer" onMouseDown={event => event.stopPropagation()}>
      <div className="bookmark-copy">
        <strong>{value.title || url.hostname}</strong>
        {value.description && <span className="bookmark-description">{value.description}</span>}
        <span className="bookmark-url"><ExternalLink size={13} aria-hidden="true"/><span>{url.href}</span></span>
      </div>
      <div className="bookmark-preview" aria-hidden="true">
        {image && brokenImage !== image
          ? <img src={image} alt="" referrerPolicy="no-referrer" loading="lazy" decoding="async" onError={() => setBrokenImage(image)}/>
          : <Globe2 size={26} />}
      </div>
    </a> : <span className="bookmark-empty">Ссылка недоступна</span>}
    {!readOnly && <button type="button" className="icon-button bookmark-settings" title="Настройки веб-закладки"
      aria-label="Настройки веб-закладки" onMouseDown={event => event.stopPropagation()} onClick={() => setEditing(true)}><Settings2 size={16}/></button>}
    {editing && <BookmarkDialog value={value} close={() => setEditing(false)} save={next => { update(next); setEditing(false) }} />}
  </div>
}
