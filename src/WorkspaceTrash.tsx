import { DismissibleDialog } from './DismissibleDialog'
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { RotateCcw, Search, Trash2, X } from 'lucide-react'
import { titleOf, type Page } from './model'
import { Editor } from './Editor'
import { itemIcon } from './IconPicker'
import { PageCoverPreview } from './PageMedia'
import { WorkspaceBoundary } from './Startup'

export function WorkspaceTrash({ pages, restore, empty, scope, theme, renderDatabase, renderProperties }: {
  pages: Page[]; restore: (id: string) => void; empty: (ids: string[]) => void; scope: string; theme: 'light' | 'dark'
  renderDatabase: (id: string, page: Page, index: Map<string, Page>) => ReactNode
  renderProperties: (page: Page, index: Map<string, Page>) => ReactNode
}) {
  const [query, setQuery] = useState('')
  const [confirmIds, setConfirmIds] = useState<string[]>([])
  const emptyButton = useRef<HTMLButtonElement>(null)
  const cancelEmptyButton = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (confirmIds.length) cancelEmptyButton.current?.focus()
  }, [confirmIds])
  const [previewId, setPreviewId] = useState('')
  const [error, setError] = useState('')
  const modal = useRef<HTMLDialogElement>(null)
  const trash = useRef<HTMLElement>(null)
  const index = useMemo(() => new Map(pages.map(page => [page.id, page])), [pages])
  const preview = index.get(previewId)
  const Icon = itemIcon(preview?.icon)
  useEffect(() => {
    if (preview && !modal.current?.open) modal.current?.showModal()
  }, [preview])
  const trashed = useMemo(() => {
    return pages.filter(page => page.trashed).map(page => {
      const parents = []
      const seen = new Set([page.id])
      let id = page.parentId
      while (id && !seen.has(id)) {
        const parent = index.get(id)
        if (!parent) break
        seen.add(id)
        parents.unshift(titleOf(parent))
        id = parent.parentId
      }
      return { id: page.id, icon: page.icon, title: titleOf(page), path: parents.join(' / ') }
    })
  }, [pages, index])
  const needle = query.trim().toLocaleLowerCase('ru')
  const results = trashed.filter(item => (item.title + ' ' + item.path).toLocaleLowerCase('ru').includes(needle))
  return <><section id="workspace-trash" ref={trash} popover="auto" className="popup workspace-popover workspace-trash-panel" aria-label="Корзина"
    onBeforeToggle={event => {
      if (event.newState === 'open') setQuery('')
      setConfirmIds([])
    }}>
    <header className="trash-panel-heading">
      <h2>Корзина</h2>
      {!!trashed.length && !confirmIds.length && <button ref={emptyButton} type="button" className="button ghost small danger-text"
        onClick={() => setConfirmIds(trashed.map(item => item.id))}><Trash2 size={15} aria-hidden="true"/> Очистить корзину</button>}
    </header>
    {!!confirmIds.length && <div className="trash-confirm">
      <p role="alert">Страницы и записи из корзины, включая вложенные страницы, будут удалены без возможности восстановления.</p>
      <div>
        <button type="button" className="button secondary small" ref={cancelEmptyButton}
          onClick={() => { setConfirmIds([]); requestAnimationFrame(() => emptyButton.current?.focus()) }}>Отмена</button>
        <button type="button" className="button ghost small danger-text" onClick={() => {
          empty(confirmIds)
          setConfirmIds([])
        }}>Удалить навсегда</button>
      </div>
    </div>}
    {!!trashed.length && <label className="trash-search"><Search size={16} aria-hidden="true"/>
      <input type="search" value={query} aria-label="Поиск в корзине" placeholder="Поиск в корзине"
        onChange={event => setQuery(event.currentTarget.value)}/>
    </label>}
    {results.length ? <ul className="trash-results">{results.map(item => {
      const ItemIcon = itemIcon(item.icon)
      return <li key={item.id}>
      <button type="button" className="trash-row-open" onClick={() => { setError(''); setPreviewId(item.id) }}>
        <ItemIcon size={16} aria-hidden="true"/><span><strong>{item.title}</strong>{item.path && <small>{item.path}</small>}</span>
      </button>
      <button className="icon-button" type="button" aria-label={'Восстановить «' + item.title + '»'} title="Восстановить"
        onClick={() => restore(item.id)}><RotateCcw size={16} aria-hidden="true"/></button>
    </li>})}</ul> : <p>{trashed.length ? 'Ничего не найдено.' : 'Корзина пуста.'}</p>}
  </section>
  {preview && <DismissibleDialog ref={modal} className="cloud-dialog trash-preview" aria-labelledby="trash-preview-title"
    onClose={event => {
      event.stopPropagation()
      setPreviewId('')
      if (trash.current && !trash.current.matches(':popover-open')) trash.current.showPopover()
    }}>
    <header className="dialog-top">
      <span>Корзина</span>
      <button className="icon-button" aria-label="Закрыть просмотр" type="button" onClick={() => modal.current?.close()}><X size={18}/></button>
    </header>
    {preview.cover && <PageCoverPreview value={preview.cover} position={preview.coverPosition}/>}
    <h2 id="trash-preview-title"><Icon size={24} aria-hidden="true"/>{titleOf(preview)}</h2>
    {renderProperties(preview, index)}
    {error && <p role="alert" className="error-text">{error}</p>}
    <WorkspaceBoundary key={preview.id} page>
    <Editor key={preview.id} page={preview} readOnly scope={scope} theme={theme} onError={setError} onChange={() => { }}
      getPage={id => index.get(id)} renderDatabase={id => <div className="trash-database" inert>{renderDatabase(id, preview, index)}</div>}
      renderPageLink={id => {
        const linked = index.get(id)
        const LinkIcon = itemIcon(linked?.icon)
        return linked ? <button className="button ghost small" type="button" onClick={() => { setError(''); setPreviewId(id) }}>
          <LinkIcon size={16} aria-hidden="true"/>{titleOf(linked)}
        </button> : null
      }}/>
    </WorkspaceBoundary>
    {preview.trashed && <button className="button secondary small" type="button" onClick={() => {
      restore(preview.id)
      modal.current?.close()
    }}><RotateCcw size={15} aria-hidden="true"/> Восстановить</button>}
  </DismissibleDialog>}</>
}
