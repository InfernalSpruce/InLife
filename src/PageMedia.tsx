import { DismissibleDialog } from './DismissibleDialog'
import { useContext, createContext, useEffect, useRef, useState, type CSSProperties, type FormEvent } from 'react'
import { ImagePlus, Move, X } from 'lucide-react'
import { coverPresets } from './coverPresets'
import { resolveFile, uploadFile } from './storage'
import type { CoverPosition } from './model'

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

function percent(value?: number) {
  return Number.isFinite(value) ? Math.min(100, Math.max(0, value!)) : 50
}

function coverStyle(position?: CoverPosition) {
  return { '--cover-position': percent(position?.x) + '% ' + percent(position?.y) + '%' } as CSSProperties
}

export function PageCover({ value, position, change, changePosition, readOnly = false }: {
  value?: string; position?: CoverPosition; change: (value?: string) => void
  changePosition?: (position: CoverPosition) => void; readOnly?: boolean
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [showActions, setShowActions] = useState(false)
  const controlsTimer = useRef<number | undefined>(undefined)
  useEffect(() => () => window.clearTimeout(controlsTimer.current), [])
  const image = useRef<HTMLDivElement>(null)
  const [draft, setDraft] = useState<{ source: string; position: CoverPosition }>()
  const drag = useRef<{ pointer: number; x: number; y: number; start: CoverPosition; overflowX: number; overflowY: number }>(undefined)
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
  const adjusting = !!value && draft?.source === value && !readOnly
  const current = adjusting ? draft?.position : position
  function cancel() {
    drag.current = undefined
    setDraft(undefined)
  }
  return <div className={'page-cover-area' + (value ? ' has-cover' : '')} data-adjusting={adjusting || undefined} data-show-actions={showActions || undefined} onKeyDown={event => {
    if (adjusting && event.key === 'Escape') { event.preventDefault(); cancel() }
  }}>
    {value && <div ref={image} className="page-cover" data-cover={cover || undefined} data-adjusting={adjusting || undefined}
      onClick={() => {
        if (readOnly || adjusting || !matchMedia('(max-width: 680px)').matches) return
        setShowActions(true)
        window.clearTimeout(controlsTimer.current)
        controlsTimer.current = window.setTimeout(() => setShowActions(false), 5000)
      }}
      style={coverStyle(current)} tabIndex={adjusting ? 0 : undefined}
      aria-label={adjusting ? 'Положение обложки. Используйте клавиши со стрелками' : undefined}
      onPointerDown={event => {
        if (!adjusting || event.button !== 0 || !current) return
        const element = event.currentTarget
        const img = element.querySelector('img')
        if (!img?.naturalWidth || !img.naturalHeight) return
        const { width, height } = img.getBoundingClientRect()
        const scale = Math.max(width / img.naturalWidth, height / img.naturalHeight)
        drag.current = { pointer: event.pointerId, x: event.clientX, y: event.clientY, start: current,
          overflowX: img.naturalWidth * scale - width, overflowY: img.naturalHeight * scale - height }
        element.setPointerCapture(event.pointerId)
      }}
      onPointerMove={event => {
        const active = drag.current
        if (!adjusting || !active || active.pointer !== event.pointerId) return
        const x = active.overflowX > .5 ? percent(active.start.x - 100 * (event.clientX - active.x) / active.overflowX) : active.start.x
        const y = active.overflowY > .5 ? percent(active.start.y - 100 * (event.clientY - active.y) / active.overflowY) : active.start.y
        setDraft({ source: value, position: { x, y } })
      }}
      onLostPointerCapture={() => { drag.current = undefined }}
      onKeyDown={event => {
        if (!adjusting || !current) return
        const direction = { ArrowLeft: [5, 0], ArrowRight: [-5, 0], ArrowUp: [0, 5], ArrowDown: [0, -5] }[event.key]
        if (!direction) return
        event.preventDefault()
        setDraft({ source: value, position: { x: percent(current.x + direction[0]), y: percent(current.y + direction[1]) } })
      }}>
      {!cover && <ImageAsset source={value} className="cover-image" />}
    </div>}
    {!readOnly && <div className="cover-actions" data-export-control>
    {adjusting ? <>
      <button type="button" className="button secondary small cover-button" onClick={cancel}>Отмена</button>
      <button type="button" className="button primary small cover-apply" onClick={() => {
        if (current) changePosition?.(current)
        cancel()
      }}>Применить</button>
    </> : <>
    <button type="button" className="button secondary small cover-button" onClick={() => { setShowActions(false); setTab('gallery'); dialog.current?.showModal() }}>
      <ImagePlus size={15} aria-hidden="true" /> {value ? 'Изменить обложку' : 'Добавить обложку'}
    </button>
    {value && !cover && changePosition && <button type="button" className="button secondary small cover-button" onClick={() => {
      setDraft({ source: value, position: { x: percent(position?.x), y: percent(position?.y) } })
      requestAnimationFrame(() => image.current?.focus({ preventScroll: true }))
    }}><Move size={15} aria-hidden="true"/> Положение</button>}
    </>}
    </div>}
    {!readOnly && (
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
    </DismissibleDialog>)}
  </div>
}

export function PageCoverPreview({ value, position }: { value: string; position?: CoverPosition }) {
  return <div className="link-card-cover" style={coverStyle(position)} data-cover={value.startsWith('preset:') ? value.slice(7) : undefined}>
    {!value.startsWith('preset:') && <ImageAsset source={value} className="cover-image" />}
  </div>
}
