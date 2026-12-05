import { useMemo, useState } from 'react'
import { RotateCcw, Search } from 'lucide-react'
import { titleOf, type Page } from './model'

export function WorkspaceTrash({ pages, restore }: { pages: Page[]; restore: (id: string) => void }) {
  const [query, setQuery] = useState('')
  const trashed = useMemo(() => {
    const index = new Map(pages.map(page => [page.id, page]))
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
      return { id: page.id, title: titleOf(page), path: parents.join(' / ') }
    })
  }, [pages])
  const needle = query.trim().toLocaleLowerCase('ru')
  const results = trashed.filter(item => (item.title + ' ' + item.path).toLocaleLowerCase('ru').includes(needle))
  return <section id="workspace-trash" popover="auto" className="popup workspace-popover workspace-trash-panel" aria-label="Корзина"
    onBeforeToggle={event => { if (event.newState === 'open') setQuery('') }}>
    <h2>Корзина</h2>
    {!!trashed.length && <label className="trash-search"><Search size={16} aria-hidden="true"/>
      <input type="search" value={query} aria-label="Поиск в корзине" placeholder="Поиск в корзине"
        onChange={event => setQuery(event.currentTarget.value)}/>
    </label>}
    {results.length ? <ul className="trash-results">{results.map(item => <li key={item.id}>
      <div><strong>{item.title}</strong>{item.path && <small>{item.path}</small>}</div>
      <button className="icon-button" type="button" aria-label={'Восстановить «' + item.title + '»'} title="Восстановить"
        onClick={() => restore(item.id)}><RotateCcw size={16} aria-hidden="true"/></button>
    </li>)}</ul> : <p>{trashed.length ? 'Ничего не найдено.' : 'Корзина пуста.'}</p>}
  </section>
}
