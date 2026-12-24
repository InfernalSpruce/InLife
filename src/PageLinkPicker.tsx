import { DismissibleDialog } from './DismissibleDialog'
import { useEffect, useRef, useState } from 'react'
import { AlignLeft, CreditCard, TextCursor, X } from 'lucide-react'
import { itemIcon } from './IconPicker'
import { titleOf, type Page } from './model'
import { normalizeSearch } from './workspaceSearch'

export type PageLinkFormat = 'inline' | 'row' | 'medium' | 'card'

const formats = [
  ['inline', 'В тексте', TextCursor], ['row', 'Маленькая', AlignLeft],
  ['medium', 'Средняя', CreditCard], ['card', 'Большая', CreditCard],
] as const

export function PageLinkPicker({ pages, close, choose, inlineOnly = false, initialQuery = '' }: { initialQuery?: string; inlineOnly?: boolean; pages: Page[]; close: () => void; choose: (page: Page, format: PageLinkFormat) => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [query, setQuery] = useState(initialQuery)
  const [format, setFormat] = useState<PageLinkFormat>('row')
  useEffect(() => { if (!dialog.current?.open) dialog.current?.showModal() }, [])
  const needle = normalizeSearch(query.trim())
  const results = pages.filter(page => normalizeSearch(titleOf(page)).includes(needle))
  return <DismissibleDialog ref={dialog} onClose={close} className="cloud-dialog page-link-dialog" aria-label="Ссылка на страницу">
    <div className="dialog-top">
      <h2>{inlineOnly ? 'Референсная ссылка' : 'Ссылка на страницу'}</h2>
      <button type="button" className="icon-button" aria-label="Закрыть" onClick={() => dialog.current?.close()}><X size={18} /></button>
    </div>
    {!inlineOnly && <div className="media-tabs" aria-label="Формат ссылки">
      {formats.map(([id, label, Icon]) => <button key={id} type="button" aria-pressed={format === id} onClick={() => setFormat(id)}>
        <Icon size={15} aria-hidden="true" /> {label}</button>)}
    </div>}
    <label>Найти страницу<input type="search" autoFocus value={query} onChange={event => setQuery(event.target.value)} /></label>
    <div className="link-database-list">
      {results.slice(0, 60).map(page => {
        const Icon = itemIcon(page.icon)
        return <button key={page.id} type="button" className="view-menu-item" onClick={() => choose(page, inlineOnly ? 'inline' : format)}>
          <Icon size={16} aria-hidden="true" /> {titleOf(page)}
        </button>
      })}
      {!results.length && <p>Подходящих страниц нет.</p>}
    </div>
  </DismissibleDialog>
}
