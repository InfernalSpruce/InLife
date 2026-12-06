import { DismissibleDialog } from './DismissibleDialog'
import { useContext, createContext, useEffect, useRef, useState, type FormEvent } from 'react'
import { ImagePlus, X } from 'lucide-react'
import { coverPresets } from './coverPresets'
import { resolveFile, uploadFile } from './storage'

export const MediaScope = createContext('local')

export function ImageAsset({ source, className }: { source: string; className?: string }) {
  const scope = useContext(MediaScope)
  const [resolved, setResolved] = useState<{ source: string; url: string }>()
  const [failed, setFailed] = useState('')
  useEffect(() => {
    let current = true
    void resolveFile(scope, source).then(url => {
      if (current) setResolved({ source, url })
    }).catch(() => { if (current) setFailed(source) })
    return () => { current = false }
  }, [scope, source])
  const url = resolved?.source === source ? resolved.url : ''
  if (!url || failed === source) return <ImagePlus size={17} aria-hidden="true" data-export-pending={failed !== source || undefined} />
  return <img className={className} src={url} alt="" draggable={false} referrerPolicy="no-referrer" onError={() => setFailed(source)} />
}

export function ImageSourceForm({ choose, mode = 'both' }: { choose: (value: string) => void; mode?: 'both' | 'upload' | 'link' }) {
  const scope = useContext(MediaScope)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  function link(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    try {
      const url = new URL(String(new FormData(event.currentTarget).get('image-url')).trim())
      if (url.protocol !== 'https:' || url.username || url.password) throw new Error()
      choose(url.href)
    } catch { setError('Укажите ссылку на изображение, начинающуюся с https://.') }
  }
  return <div className="image-source">
    {mode !== 'link' && <label className="cover-upload-label"><span className="button primary small">{mode === 'upload' ? 'Выбрать фото' : 'С устройства'}</span><input aria-label="Выбрать фото" type="file" accept="image/*" disabled={busy} onChange={async event => {
      const file = event.target.files?.[0]
      if (!file) return
      if (!file.type.startsWith('image/')) { setError('Выберите файл изображения.'); return }
      setError('')
      setBusy(true)
      try { choose(await uploadFile(scope, file)) }
      catch (reason) { setError(reason instanceof Error ? reason.message : 'Не удалось загрузить изображение.') }
      finally { setBusy(false) }
    }} /></label>}
    {mode !== 'upload' && <form onSubmit={link}>
      <label>По ссылке<input type="url" name="image-url" placeholder="https://…" required disabled={busy} /></label>
      <button type="submit" className="button secondary small" disabled={busy}>Применить ссылку</button>
    </form>}
    {busy && <p role="status">Загружаем изображение…</p>}
    {error && <p role="alert" className="error-text">{error}</p>}
  </div>
}

export function PageCover({ value, change }: { value?: string; change: (value?: string) => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [tab, setTab] = useState<'gallery' | 'upload' | 'link'>('gallery')
  const scope = useContext(MediaScope)
  const historyKey = 'inlife-covers:' + scope
  const [recent, setRecent] = useState<string[]>(() => {
    try { return JSON.parse(localStorage.getItem(historyKey) ?? '[]') } catch { return [] }
  })
  const choose = (next?: string) => {
    if (next && !next.startsWith('preset:')) {
      const updated = [next, ...recent.filter(item => item !== next)].slice(0, 8)
      setRecent(updated)
      localStorage.setItem(historyKey, JSON.stringify(updated))
    }
    change(next); dialog.current?.close()
  }
  const cover = value?.startsWith('preset:') ? value.slice(7) : ''
  return <div className={'page-cover-area' + (value ? ' has-cover' : '')}>
    {value && <div className="page-cover" data-cover={cover || undefined}>
      {!cover && <ImageAsset source={value} className="cover-image" />}
    </div>}
    <button type="button" className="button secondary small cover-button" onClick={() => { setTab('gallery'); dialog.current?.showModal() }}>
      <ImagePlus size={15} aria-hidden="true" /> {value ? 'Изменить обложку' : 'Добавить обложку'}
    </button>
    <DismissibleDialog ref={dialog} className="cloud-dialog cover-dialog" aria-label="Обложка страницы">
      <div className="dialog-top"><h2>Обложка страницы</h2><button type="button" className="icon-button" aria-label="Закрыть" onClick={() => dialog.current?.close()}><X size={18} /></button></div>
      <div className="media-tabs">
        <button type="button" aria-pressed={tab === 'gallery'} onClick={() => setTab('gallery')}>Галерея</button>
        <button type="button" aria-pressed={tab === 'upload'} onClick={() => setTab('upload')}>Загрузить</button>
        <button type="button" aria-pressed={tab === 'link'} onClick={() => setTab('link')}>Ссылка</button>
        {value && <button type="button" className="cover-clear" onClick={() => choose(undefined)}>Убрать</button>}
      </div>
      {tab === 'gallery' ? <div className="cover-grid">
        {Object.entries(coverPresets).map(([id, name]) => <button key={id} type="button" title={name} aria-label={name}
          aria-pressed={id === cover} data-cover={id} onClick={() => choose('preset:' + id)} />)}
      </div> : <ImageSourceForm choose={choose} mode={tab} />}
      {tab === 'upload' && <><p className="cover-hint">Для широкой обложки подойдёт фото от 1500 px.</p>
        {!!recent.length && <section className="cover-recent"><header><h3>Недавние</h3>
          <button type="button" className="button ghost small" onClick={() => { setRecent([]); localStorage.removeItem(historyKey) }}>Очистить историю</button></header>
          <div className="cover-grid">{recent.map((item, index) => <button type="button" key={item} aria-label={'Недавняя обложка ' + (index + 1)}
            onClick={() => choose(item)}><ImageAsset source={item} className="cover-image" /></button>)}</div>
        </section>}
      </>}
    </DismissibleDialog>
  </div>
}

export function PageCoverPreview({ value }: { value: string }) {
  return <div className="link-card-cover" data-cover={value.startsWith('preset:') ? value.slice(7) : undefined}>
    {!value.startsWith('preset:') && <ImageAsset source={value} className="cover-image" />}
  </div>
}
