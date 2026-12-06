import { DismissibleDialog } from './DismissibleDialog'
import { Fragment, useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { loadFrimousseData, type FrimousseEmojiData } from '@blocknote/core/emoji-data'
import { Search, X } from 'lucide-react'

const watchers = new Map<Element, () => void>()
const visibility = new IntersectionObserver(entries => {
  for (const entry of entries) if (entry.isIntersecting) watchers.get(entry.target)?.()
}, { rootMargin: '140px' })

const artwork = new Map<string, Promise<Record<string, string>>>()

function loadArtwork(key: string) {
  const group = key.slice(0, 3)
  let request = artwork.get(group)
  if (!request) {
    request = fetch('/twemoji/' + group + '.json').then(response => {
      if (!response.ok) throw new Error('Emoji artwork unavailable')
      return response.json() as Promise<Record<string, string>>
    }).catch(() => {
      artwork.delete(group)
      return {}
    })
    artwork.set(group, request)
  }
  return request.then(images => images[key] ?? images[key.replaceAll('-fe0f', '')])
}

export function EmojiArtwork({ emoji, hidden, size, lazy = false }: { emoji: string; lazy?: boolean; hidden?: boolean | 'true' | 'false'; size?: number | string }) {
  const [image, setImage] = useState<{ emoji: string; src?: string }>()
  const placeholder = useRef<HTMLSpanElement>(null)
  useEffect(() => {
    let active = true
    const node = lazy ? placeholder.current : null
    function unobserve() {
      if (!node) return
      watchers.delete(node)
      visibility.unobserve(node)
    }
    const normalized = emoji.includes('\u200d') ? emoji : emoji.replaceAll('\ufe0f', '')
    const key = Array.from(normalized, value => value.codePointAt(0)!.toString(16)).join('-')
    function load() {
      unobserve()
      void loadArtwork(key).then(svg => {
        if (active) setImage({ emoji, src: svg && 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg) })
      })
    }
    if (node) {
      watchers.set(node, load)
      visibility.observe(node)
    } else load()
    return () => { active = false; unobserve() }
  }, [emoji, lazy])
  if (image?.emoji === emoji && image.src) return <img className="asset-emoji" src={image.src} style={{ width: size, height: size }}
    alt={hidden ? '' : emoji} aria-hidden={hidden} draggable={false} loading="lazy" />
  if (image?.emoji === emoji) return <span className="asset-emoji-fallback" aria-hidden={hidden} style={{ fontSize: size }}>{emoji}</span>
  return <span ref={placeholder} className="asset-emoji" role={hidden ? undefined : 'img'} aria-label={hidden ? undefined : emoji}
    aria-hidden={hidden} style={{ width: size, height: size }} />
}

let emojiData: Promise<FrimousseEmojiData> | undefined

export function loadEmojiCatalog() {
  emojiData ??= loadFrimousseData('ru').catch(error => {
    emojiData = undefined
    throw error
  })
  return emojiData
}

const normalize = (value: string) => value.normalize('NFC').toLocaleLowerCase('ru')
  .replaceAll('ё', 'е').replace(/[\uFE0E\uFE0F\u{1F3FB}-\u{1F3FF}]/gu, '')
const searchable = new WeakMap<FrimousseEmojiData, Map<string, string>>()

export function findEmojis(data: FrimousseEmojiData, query: string) {
  const tokens = normalize(query.trim()).split(/\s+/).filter(Boolean)
  if (!tokens.length) return data.emojis
  let index = searchable.get(data)
  if (!index) {
    index = new Map(data.emojis.map(item => [item.emoji, normalize([item.emoji, item.label, ...item.tags].join(' '))]))
    searchable.set(data, index)
  }
  return data.emojis.filter(item => tokens.every(token => index.get(item.emoji)!.includes(token)))
}

export function EmojiCatalog({ value, select }: { value?: string; select: (emoji: string) => void }) {
  const [data, setData] = useState<FrimousseEmojiData>()
  const [failed, setFailed] = useState(false)
  const [query, setQuery] = useState('')
  const [tabStop, setTabStop] = useState<string>()
  const resultsRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    let active = true
    loadEmojiCatalog().then(result => { if (active) setData(result) }, () => { if (active) setFailed(true) })
    return () => { active = false }
  }, [])

  const search = query.trim()
  const results = useMemo(() => data ? findEmojis(data, search) : [], [data, search])
  const labels = useMemo(() => new Map(data?.categories.map(category => [category.index, category.label])), [data])
  const focusableEmoji = tabStop ?? results[0]?.emoji

  function moveFocus(event: KeyboardEvent<HTMLDivElement>) {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
    const focused = event.target
    if (!(focused instanceof HTMLButtonElement) || !focused.dataset.emoji) return
    if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) return
    const items = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('[data-emoji]')]
    const from = items.indexOf(focused)
    const direction = event.key === 'ArrowUp' || event.key === 'ArrowLeft' ? -1 : 1
    let next = event.key === 'Home' ? items[0] : event.key === 'End' ? items.at(-1) : items[from + direction]
    if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
      const row = focused.offsetTop
      const column = focused.offsetLeft
      let nearest = Infinity
      next = undefined
      for (let index = from + direction; items[index]; index += direction) {
        const button = items[index]
        if (button.offsetTop === row) continue
        if (next && button.offsetTop !== next.offsetTop) break
        const distance = Math.abs(button.offsetLeft - column)
        if (distance < nearest) {
          next = button
          nearest = distance
        }
      }
    }
    event.preventDefault()
    next?.focus()
  }

  return <>
    <label className="icon-search"><Search size={16} aria-hidden="true" />
      <input aria-label="Поиск эмодзи" placeholder="Поиск эмодзи" autoFocus value={query} onChange={event => {
        setQuery(event.target.value)
        setTabStop(undefined)
        if (resultsRef.current) resultsRef.current.scrollTop = 0
      }} onKeyDown={event => {
        if (event.nativeEvent.isComposing || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
        if (event.key === 'ArrowDown' && results.length) {
          event.preventDefault()
          resultsRef.current?.querySelector<HTMLButtonElement>('[data-emoji]')?.focus()
        }
        if (event.key === 'Enter' && search && results[0]) {
          event.preventDefault()
          select(results[0].emoji)
        }
      }} />
    </label>
    <div ref={resultsRef} className="icon-picker-results emoji-results">
      {!data && <p role="status">{failed ? 'Не удалось загрузить эмодзи.' : 'Загружаем эмодзи…'}</p>}
      {data && !results.length && <p role="status">Совпадений нет.</p>}
      <div className="emoji-grid" onKeyDown={moveFocus}>
        {results.map((item, index) => <Fragment key={item.emoji}>
          {!search && item.category !== results[index - 1]?.category &&
            <h3 className="emoji-group-title">{labels.get(item.category)}</h3>}
          <button type="button" className="emoji-option" data-emoji={item.emoji} title={item.label} aria-label={item.label}
            aria-pressed={value === item.emoji} tabIndex={item.emoji === focusableEmoji ? 0 : -1}
            onFocus={() => setTabStop(item.emoji)} onClick={() => select(item.emoji)}>
            <EmojiArtwork emoji={item.emoji} hidden lazy size={19} />
          </button>
        </Fragment>)}
      </div>
    </div>
    <a className="emoji-attribution" href="/twemoji-license.txt" target="_blank" rel="noreferrer">Twemoji · CC BY 4.0</a>
  </>
}

export function EmojiCatalogDialog({ value, select, close }: { value?: string; select: (emoji: string) => void; close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => { dialog.current?.showModal() }, [])
  return <DismissibleDialog ref={dialog} className="cloud-dialog icon-dialog" aria-label="Выбрать эмодзи" onClose={close}>
    <div className="dialog-top">
      <h2>Выбрать эмодзи</h2>
      <button type="button" className="icon-button" aria-label="Закрыть" onClick={close}><X size={18}/></button>
    </div>
    <EmojiCatalog value={value} select={select} />
  </DismissibleDialog>
}
