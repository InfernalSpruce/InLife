import type { ReactNode } from 'react'
import { Download, History, Link2, ListTree, Maximize, MoveUpRight, Type } from 'lucide-react'
import { titleOf, type Field, type Page } from './model'

export function PageSettings({ page, fields, moveTargets, update, move, copy, exportPage, exportAll, openHistory, mobileActions, publication }: {
  page: Page
  fields?: Field[]
  moveTargets?: Page[]
  update: (settings: Partial<Page>) => void
  move: (parentId: string | null) => void
  copy: () => void
  exportPage: () => void
  exportAll: () => void
  openHistory?: () => void
  mobileActions?: ReactNode
  publication?: ReactNode

}) {
  return <div className="popup page-settings">
    {(mobileActions || publication) && <div className="page-settings-group">{mobileActions}{publication}</div>}
    <div className="page-settings-group">
      <label><span><Maximize size={16} aria-hidden="true" /> На всю ширину</span>
        <input role="switch" type="checkbox" checked={!!page.fullWidth} onChange={event => update({ fullWidth: event.target.checked })} /></label>
      <label><span><ListTree size={16} aria-hidden="true" />Оглавление</span><input role="switch" type="checkbox" checked={!!page.showOutline} onChange={event => update({ showOutline: event.target.checked })} /></label>
      <label><span><Type size={15} strokeWidth={1.6} aria-hidden="true" />Мелкий текст</span><input role="switch" type="checkbox" checked={!!page.smallText} onChange={event => update({ smallText: event.target.checked })} /></label>
      <label><span><Type size={16} aria-hidden="true" /> Шрифт</span>
        <select value={page.font ?? 'default'} onChange={event => update({ font: event.target.value as Page['font'] })}>
          <option value="default">Основной</option><option value="serif">С засечками</option><option value="mono">Моноширинный</option>
        </select>
      </label>
    </div>
    {!!fields?.length && <details className="record-field-settings">
      <summary>Свойства записи</summary>
      {fields.map(field => <label key={field.id}>{field.name}<input type="checkbox" checked={!page.hiddenPropertyIds?.includes(field.id)}
        onChange={event => {
          const hidden = page.hiddenPropertyIds ?? []
          update({ hiddenPropertyIds: event.target.checked ? hidden.filter(id => id !== field.id) : [...hidden, field.id] })
        }} /></label>)}
    </details>}
    {moveTargets && <label className="page-move"><span><MoveUpRight size={15} aria-hidden="true" />Переместить в</span>
      <select value={page.parentId ?? ''} onChange={event => move(event.target.value || null)}>
        <option value="">Верхний уровень</option>
        {moveTargets.map(item => <option value={item.id} key={item.id}>{titleOf(item)}</option>)}
      </select>
    </label>}

    <div className="page-settings-group">
      <button type="button" className="view-menu-item" onClick={copy}><Link2 size={16} aria-hidden="true" /> Копировать ссылку</button>
      {openHistory && <button type="button" className="view-menu-item" onClick={openHistory}><History size={16} aria-hidden="true" /> История страницы</button>}
      <button type="button" className="view-menu-item" onClick={exportPage}><Download size={16} aria-hidden="true" /> Экспорт страницы</button>
      <button type="button" className="view-menu-item" onClick={exportAll}><Download size={16} aria-hidden="true" /> Экспорт пространства</button>
    </div>
  </div>
}

export function PageOutline({ page }: { page: Page }) {
  const links: { id?: string; label: string; level: number; index: number }[] = []
  let headingIndex = 0
  function collect(blocks: Page['blocks']) {
    for (const block of blocks) {
      if (block.type === 'heading') {
        const index = headingIndex++
        const label = typeof block.content === 'string' ? block.content : Array.isArray(block.content) ? block.content
          .map(item => typeof item === 'string' ? item : item.type === 'text' ? item.text : '').join('') : ''
        if (label.trim()) links.push({ id: block.id, label, index, level: block.props?.level ?? 1 })
      }
      if (block.children?.length) collect(block.children)
    }
  }
  collect(page.blocks)
  return <nav className="page-outline" aria-label="Оглавление">
    <strong>Оглавление</strong>
    {links.length ? <ul>{links.map(link => <li key={link.id ?? link.index} style={{ marginInlineStart: Math.min(link.level - 1, 4) * 12 }}>
      <button type="button" onClick={() => {
        const heading = link.id ? document.querySelector('[data-id="' + CSS.escape(link.id) + '"]')
          : document.querySelectorAll('.editor-container [data-content-type="heading"]')[link.index]
        heading?.scrollIntoView({ block: 'center' })
      }}>
        {link.label}
      </button>
    </li>)}</ul> : <p>На странице пока нет заголовков.</p>}
  </nav>
}
