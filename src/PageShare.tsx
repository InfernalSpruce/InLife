import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import { ChevronRight, Download, ExternalLink, Eye, Globe2, Link2, ListTree, Share2, FolderTree, X } from 'lucide-react'
import { cloud, cloudProjectUrl } from './storage'
import { cloudDeadline, cloudReadTimeout } from './cloudConnection'
import type { CoverPosition, Page } from './model'
import { readCloudSpace } from './spaces'
import { visibleWorkspacePages } from './pageBranches'
import { defaultPresentation, publishedDocument, type Presentation, type PublishedDocument } from './sharedDocument'
import { SharedWorkspace } from './SharedWorkspace'
import { PageCoverPreview } from './PageMedia'
import { useAnchoredPopover } from './useAnchoredPopover'

type Line = { type: string; text: string; image?: string; target?: string; children?: Line[] }
type SharedPage = { id: string; title: string; cover?: string; coverPosition?: CoverPosition; parentId?: string; lines: Line[] }
type SharedDocument = { root: string; pages: SharedPage[]; presentation?: Presentation }
type ShareRow = { token: string; include_children: boolean; presentation?: Presentation | null }

const shareMarkers = new Map<string, { expires: number; request: Promise<Set<string>> }>()

function readShareMarkers(scope: string, space: string) {
  const key = scope + '/' + space
  const cached = shareMarkers.get(key)
  if (cached && cached.expires > Date.now()) return cached.request
  const deadline = cloudDeadline(cloudReadTimeout)
  const query = cloud!.from('inlife_page_shares').select('page_id')
    .eq('space_id', space).abortSignal(deadline.signal)
  const entry = { expires: Infinity, request: Promise.resolve(query).then(({ data, error }) => {
    if (error) throw error
    entry.expires = Date.now() + 90_000
    return new Set<string>(data.map(item => item.page_id))
  }).catch((error: unknown) => {
    entry.expires = Date.now() + 30_000
    throw error
  }).finally(deadline.dispose) }
  shareMarkers.set(key, entry)
  return entry.request
}

export function SharePageButton({ page, space, scope, enabled, settle, menuItem = false }: { page: Page; space: string; scope: string; enabled: boolean; menuItem?: boolean; settle: () => Promise<'saved' | 'device' | 'failed'> }) {
  const id = useId()
  const trigger = useRef<HTMLButtonElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  useAnchoredPopover(trigger, panel, 'end')
  const [share, setShare] = useState<ShareRow | null>(null)
  const [marked, setMarked] = useState(false)
  const markVersion = useRef(0)
  const [children, setChildren] = useState(false)
  const [presentation, setPresentation] = useState(defaultPresentation)
  const [loading, setLoading] = useState<'idle' | 'pending' | 'ready' | 'failed'>('idle')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [copied, setCopied] = useState(false)
  const [showUrl, setShowUrl] = useState(false)
  const localShell = location.hostname === 'inlife.example'
  const sitePreference = 'inlife:publication-site:' + cloudProjectUrl
  const [site, setSite] = useState(() => localStorage.getItem(sitePreference) ??
    (cloudProjectUrl === 'https://lajkdeppbalyyvffkvag.supabase.co' ? 'https://inlife-notes.vercel.app' : ''))
  let base = localShell ? undefined : location.href
  if (localShell) {
    try {
      const address = new URL(site.trim())
      if (address.protocol === 'https:' && !address.username && !address.password && !address.search && !address.hash && address.hostname !== 'inlife.example') base = address.href
    } catch { /* An incomplete address is not usable. */ }
  }
  const url = share && base ? new URL('?share=' + encodeURIComponent(share.token), base).href : ''

  const load = useCallback(async () => {
    if (!enabled || !cloud) return
    const version = ++markVersion.current
    setError(''); setCopied(false); setShowUrl(false); setLoading('pending')
    const deadline = cloudDeadline(cloudReadTimeout)
    try {
      const { data, error } = await cloud.from('inlife_page_shares').select('token,include_children,presentation:document->presentation')
        .eq('space_id', space).eq('page_id', page.id).abortSignal(deadline.signal).maybeSingle()
      if (markVersion.current !== version) return
      if (error) throw error
      setShare(data as ShareRow | null)
      setMarked(!!data)
      setPresentation({ ...defaultPresentation, ...(data as ShareRow | null)?.presentation })
      setChildren(data?.include_children ?? false)
      setLoading('ready')
    } catch {
      if (markVersion.current === version) setLoading('failed')
    } finally { deadline.dispose() }
  }, [enabled, page.id, space])

  useEffect(() => {
    const node = panel.current
    if (!enabled || !cloud || !node) return
    const version = markVersion.current
    let active = true
    void readShareMarkers(scope, space).then(ids => {
      if (active && markVersion.current === version) setMarked(ids.has(page.id))
    }, () => undefined)
    const onOpen = () => { if (node.matches(':popover-open')) void load() }
    node.addEventListener('toggle', onOpen)
    return () => { active = false; node.removeEventListener('toggle', onOpen) }
  }, [enabled, load, page.id, scope, space])

  async function publish(revoke = false) {
    if (!cloud || !enabled || busy || loading !== 'ready') return
    setError(''); setCopied(false); setShowUrl(false); setBusy(true)
    try {
      const table = cloud.from('inlife_page_shares')
      if (revoke && share) {
        const { error } = await table.delete().eq('token', share.token)
        if (error) throw error
        setShare(null)
        setMarked(false)
        shareMarkers.delete(scope + '/' + space)
      } else {
        if (await settle() !== 'saved') throw new Error('Сначала синхронизируйте страницу.')
        for (let attempt = 0; attempt < 3; attempt++) {
          const current = share ? await table.select('sync_id:document->>syncId,revision:document->revision')
            .eq('token', share.token).single() : null
          if (current?.error) throw current.error
          const remote = await readCloudSpace(space)
          if (!remote || !visibleWorkspacePages(remote.document.pages).some(item => item.id === page.id)) throw new Error('Страница недоступна.')
          if (Number(current?.data?.revision ?? 0) > remote.revision) continue
          const update = { include_children: children,
            document: publishedDocument(remote.document, page.id, children, presentation, remote.revision) }
          const query = share ? table.update(update).eq('token', share.token)
            : table.insert({ ...update, space_id: space, page_id: page.id })
          if (share) {
            if (current?.data?.sync_id) query.eq('document->>syncId', current.data.sync_id)
            else query.is('document->>syncId', null)
          }
          const { data, error } = await query.select('token,include_children,presentation:document->presentation').maybeSingle()
          if (error) throw error
          if (!data) continue
          setShare(data as ShareRow)
          setMarked(true)
          shareMarkers.delete(scope + '/' + space)
          return
        }
        throw new Error('Публикация изменилась во время синхронизации.')
      }
    } catch { setError('Не удалось сохранить доступ. Попробуйте ещё раз.') } finally { setBusy(false) }
  }

  async function copyLink() {
    try {
      await navigator.clipboard.writeText(url)
      setCopied(true)
    } catch { setShowUrl(true) }
  }

  return <>
    <button ref={trigger} className={menuItem ? 'view-menu-item share-menu-item' : 'button small share-page-button ' + (enabled && marked ? 'primary' : 'ghost')}
      data-published={menuItem && enabled && marked ? 'true' : undefined} type="button" aria-label="Доступ"
      popoverTarget={id} title={enabled && marked ? 'Публичный доступ открыт' : 'Доступ'}>
      <Share2 size={16}/> <span>Доступ</span>
    </button>
    <div ref={panel} id={id} className="popup share-popover" popover="auto" role="dialog" aria-labelledby={id + '-title'}>
      <header className="share-heading">
        <h2 id={id + '-title'}>Доступ к странице</h2>
        <button className="icon-button" type="button" aria-label="Закрыть" popoverTarget={id} popoverTargetAction="hide"><X size={16}/></button>
      </header>
      {!enabled ? <p className="share-note">Войдите в облачный аккаунт, чтобы опубликовать страницу.</p>
        : loading === 'failed' ? <div className="share-feedback">
          <p role="alert">Не удалось загрузить настройки ссылки.</p>
          <button type="button" className="button secondary small" onClick={() => void load()}>Повторить</button>
        </div> : loading !== 'ready' ? <p className="share-note" role="status">Загружаем настройки…</p> : <>
          <div className="share-access"><Globe2 size={16}/><strong>Публичный доступ</strong>
            <button type="button" className="share-switch" role="switch" aria-label="Публичный доступ" aria-checked={!!share}
              disabled={busy} onClick={() => void publish(!!share)} />
          </div>
          {localShell && <label className="share-site">Адрес веб-версии InLife
            <input type="url" placeholder="https://ваш-сайт.vercel.app" value={site} onChange={event => {
              setSite(event.target.value); setCopied(false); setShowUrl(false)
              localStorage.setItem(sitePreference, event.target.value)
            }} />
          </label>}
          <div className="share-link">
            <Eye size={16} aria-hidden="true"/>
            <div>Доступ по ссылке<small>Просмотр и локальные изменения</small></div>
            {share && <button className="button ghost small" type="button" disabled={busy || !url} onClick={() => void copyLink()}>
              <Link2 size={15}/> Копировать ссылку
            </button>}
          </div>
          {showUrl && <input className="share-url" aria-label="Публичная ссылка" value={url} readOnly onFocus={event => event.currentTarget.select()}/>}
          <div className="share-options">
            <label className="share-children"><FolderTree size={16}/> <span>Включить подстраницы</span>
              <input type="checkbox" checked={children} disabled={busy} onChange={event => { setChildren(event.target.checked); setCopied(false) }} />
            </label>
            {([
              ['outline', 'Показать оглавление', ListTree],
              ['path', 'Показать путь к странице', ChevronRight],
              ['download', 'Показать скачивание Markdown', Download],
            ] as const).map(([key, title, Icon]) => <div className="share-option" key={key}><Icon size={16}/><span>{title}</span>
              <button type="button" className="share-switch" role="switch" aria-label={title} aria-checked={presentation[key]}
                disabled={busy} onClick={() => setPresentation(current => ({ ...current, [key]: !current[key] }))} />
            </div>)}
          </div>
          <p className="share-note">{share
            ? 'Изменения страницы появляются по ссылке после облачной синхронизации.'
            : 'Включите доступ, чтобы открывать страницу по ссылке.'}</p>
          {share && <footer className="share-buttons">
            <button type="button" className="button secondary small" disabled={busy}
              onClick={() => void publish()}>Сохранить настройки</button>
            {url && <a className="button ghost small" href={url} target="_blank" rel="noopener noreferrer" aria-label="Открыть опубликованную страницу"><ExternalLink size={16}/></a>}
          </footer>}

        </>}
      {busy && <p className="share-note" role="status">Сохраняем настройки…</p>}
      {copied && <p className="share-note" role="status">Ссылка скопирована.</p>}
      {error && <p className="share-note" role="alert">{error}</p>}
    </div>
  </>
}

function downloadSharedPage(page: SharedPage) {
  const escape = (text: string) => text.replace(/[<>&]/g, char => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;' })[char]!)
  function lines(items: Line[]): string {
    return items.map(line => {
      const text = escape(line.text)
      const body = line.image ? '![' + text.replace(/[\\[\\]]/g, '') + '](<' + line.image + '>)'
        : line.type === 'heading' ? '## ' + text : line.type === 'divider' ? '---' : text
      return body + (line.children?.length ? '\\n\\n' + lines(line.children) : '')
    }).join('\\n\\n')
  }
  const blob = new Blob(['# ' + escape(page.title) + '\\n\\n' + lines(page.lines) + '\\n'], { type: 'text/markdown;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const link = window.document.createElement('a')
  link.href = url; link.download = page.title.replace(/[<>:"/\\\\|?*]/g, '-') + '.md'; link.click()
  setTimeout(() => URL.revokeObjectURL(url), 30_000)
}

function SharedLine({ line, anchor }: { line: Line; anchor?: string }) {
  const title = line.type === 'heading' ? <h2 id={anchor}>{line.text}</h2> : line.type === 'quote' ? <blockquote>{line.text}</blockquote>
    : line.type === 'checkListItem' ? <label className="shared-check"><input aria-label={line.text || 'Отметить задачу'} type="checkbox" />{line.text}</label>
    : line.type === 'codeBlock' ? <pre>{line.text}</pre> : line.type === 'divider' ? <hr />
    : line.type === 'link' && line.target ? <p><a href={'#' + encodeURIComponent(line.target)}>{line.text}</a></p>
    : line.text && <p>{line.text}</p>
  return (line.type === 'toggleListItem' || line.type === 'heading' && !!line.children?.length)
    ? <details className="shared-line shared-toggle"><summary>{line.text}</summary>
      {line.children?.map((child, index) => <SharedLine line={child} key={index}/>)}</details>
    : <div className={'shared-line shared-' + (line.type === 'listvaCallout' ? 'callout' : 'block')}>
    {line.image && <img src={line.image} alt="" loading="lazy" referrerPolicy="no-referrer" />}
    {title}
    {line.children?.map((child, index) => <SharedLine line={child} key={index} />)}
  </div>
}

export function SharedPageView({ token }: { token: string }) {
  const [document, setDocument] = useState<SharedDocument | PublishedDocument | null>()
  const [id, setId] = useState(location.hash.slice(1))
  const content = useRef<HTMLElement>(null)
  useEffect(() => {
    function selectPage(event: KeyboardEvent) {
      if ((!event.ctrlKey && !event.metaKey) || event.altKey || event.shiftKey || event.code !== 'KeyA') return
      if (event.target instanceof Element && event.target.closest('input,textarea,select,[contenteditable=true],[popover],dialog')) return
      const page = content.current?.querySelector('.shared-document') ?? content.current
      const selection = window.getSelection()
      if (!page || !selection) return
      event.preventDefault()
      const range = window.document.createRange()
      range.selectNodeContents(page)
      selection.removeAllRanges()
      selection.addRange(range)
    }
    window.addEventListener('keydown', selectPage)
    return () => window.removeEventListener('keydown', selectPage)
  }, [])
  useEffect(() => {
    let active = true
    if (!cloud || !/^[a-f0-9-]{36}$/i.test(token)) { setDocument(null); return }
    void cloud.rpc('read_inlife_share', { share_token: token }).then(({ data, error }) => {
      if (active) setDocument(error ? null : data)
    })
    return () => { active = false }
  }, [token])
  useEffect(() => {
    const update = () => { setId(location.hash.slice(1)); window.scrollTo(0, 0) }
    window.addEventListener('hashchange', update)
    return () => window.removeEventListener('hashchange', update)
  }, [])
  const published = document && 'version' in document && document.version === 2 ? document : undefined
  const legacy = document && 'version' in document ? undefined : document
  const page = useMemo(() => legacy?.pages.find(item => encodeURIComponent(item.id) === id) ??
    legacy?.pages.find(item => item.id === legacy.root), [legacy, id])
  let pageId = ''
  try { pageId = decodeURIComponent(id) } catch { /* Malformed hash. */ }
  const linkedChildren = new Set<string>()
  const collectLinks = (lines: Line[]) => {
    for (const line of lines) {
      if (line.target) linkedChildren.add(line.target)
      if (line.children) collectLinks(line.children)
    }
  }
  if (page) collectLinks(page.lines)
  const options = { ...defaultPresentation, ...document?.presentation }
  const parents: SharedPage[] = []
  if (page && legacy) {
    const seen = new Set([page.id])
    let parentId = page.parentId
    while (parentId && !seen.has(parentId)) {
      seen.add(parentId)
      const parent = legacy.pages.find(item => item.id === parentId)
      if (!parent) break
      parents.unshift(parent)
      parentId = parent.parentId
    }
  }
  const headings = page?.lines.flatMap((line, index) => line.type === 'heading' && line.text ? [{ title: line.text, index }] : []) ?? []
  return <main ref={content} className={'shared-page' + (published ? ' rich-shared-page' : '')}>
    <meta name="robots" content="noindex,nofollow" />
    {published ? <SharedWorkspace key={token} source={published} id={pageId} token={token}/>
      : document === undefined ? <p>Открываем страницу…</p> : !page ? <h1>Ссылка недоступна</h1> : <>
      {page.cover && <PageCoverPreview value={page.cover} position={page.coverPosition} />}
      {!!parents.length && (options.path ? <nav className="shared-path" aria-label="Путь к странице">{parents.map(parent =>
        <a key={parent.id} href={'#' + encodeURIComponent(parent.id)}>{parent.title}</a>)}</nav>
        : <a className="shared-back" href={'#' + encodeURIComponent(parents.at(-1)!.id)}>На уровень выше</a>)}
      <div className="shared-title"><h1>{page.title}</h1>
        {options.download && <button className="button secondary small" type="button" onClick={() => downloadSharedPage(page)}><Download size={15}/> Скачать Markdown</button>}
      </div>
      {options.outline && !!headings.length && <nav className="shared-outline" aria-label="Оглавление">
        {headings.map(({ index, title }) => <button key={index} className="button ghost small" type="button"
          onClick={() => window.document.getElementById('shared-heading-' + index)?.scrollIntoView()}>{title}</button>)}
      </nav>}
      {page.lines.map((line, index) => <SharedLine line={line} anchor={'shared-heading-' + index} key={index} />)}
      {legacy?.pages.filter(item => item.parentId === page.id && !linkedChildren.has(item.id)).map(item =>
        <p key={item.id}><a href={'#' + encodeURIComponent(item.id)}>{item.title}</a></p>)}
    </>}
  </main>
}
