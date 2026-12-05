import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { ArrowDownRight, ArrowUpRight, Copy, Ellipsis, Link2, PanelRight, Pencil, Plus, Star, Trash2, X } from 'lucide-react'
import { titleOf, type Page } from './model'

const actions = [
  ['favorite', 'В избранное', Star], ['duplicate', 'Создать копию', Copy], ['copy', 'Копировать ссылку', Link2],
  ['rename', 'Переименовать', Pencil], ['move', 'Переместить', ArrowDownRight], ['trash', 'В корзину', Trash2],
  ['side', 'Открыть сбоку', PanelRight], ['new-tab', 'Открыть в новой вкладке', ArrowUpRight],
] as const
export type PageAction = typeof actions[number][0]

export function PageRowActions({ page, addChild, act }: {
  page: Page
  addChild: () => void
  act: (page: Page, action: PageAction) => void
}) {
  const panel = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const [open, setOpen] = useState(false)
  const title = titleOf(page)
  useEffect(() => {
    const element = panel.current
    if (!element) return
    const update = () => setOpen(element.matches(':popover-open'))
    element.addEventListener('toggle', update)
    return () => element.removeEventListener('toggle', update)
  }, [])
  return <div className={'page-row-actions' + (open ? ' menu-open' : '')}>
    <button type="button" className="icon-button" aria-label={'Действия страницы «' + title + '»'} title="Действия страницы"
      ref={trigger} aria-expanded={open} onClick={() => {
        const rect = trigger.current?.getBoundingClientRect()
        const popup = panel.current
        if (!rect || !popup) return
        if (popup.matches(':popover-open')) { popup.hidePopover(); return }
        popup.style.left = Math.max(8, Math.min(rect.right + 4, window.innerWidth - 238)) + 'px'
        popup.style.top = Math.max(8, Math.min(rect.top, window.innerHeight - 322)) + 'px'
        popup.showPopover({ source: trigger.current ?? undefined })
        popup.querySelector('button')?.focus()
      }}><Ellipsis size={15} aria-hidden="true" /></button>
    <button type="button" className="icon-button" aria-label={'Добавить подстраницу в «' + title + '»'} title="Добавить подстраницу"
      onClick={addChild}><Plus size={15} aria-hidden="true" /></button>
    {createPortal(<div ref={panel} popover="auto" className="popup page-quick-menu" aria-label={'Действия страницы «' + title + '»'}>
      {actions.map(([id, label, Icon]) =>
        <button key={id} type="button" className="view-menu-item" onClick={() => { panel.current?.hidePopover(); act(page, id) }}>
          <Icon size={16} aria-hidden="true" />{id === 'favorite' && page.favorite ? 'Убрать из избранного' : label}
        </button>)}
    </div>, document.body)}
  </div>
}

export function PageQuickDialog({ page, mode, candidates, close, save }: {
  page: Page
  mode: 'rename' | 'move'
  candidates: Page[]
  close: () => void
  save: (value: string) => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => { if (!dialog.current?.open) dialog.current?.showModal() }, [])
  const rename = mode === 'rename'
  return <dialog ref={dialog} onClose={close} className="cloud-dialog" aria-label={rename ? 'Переименовать страницу' : 'Переместить страницу'}>
    <div className="dialog-top">
      <h2>{rename ? 'Переименовать' : 'Переместить'}</h2>
      <button type="button" aria-label="Закрыть" className="icon-button" onClick={() => dialog.current?.close()}><X size={18} /></button>
    </div>
    <form onSubmit={event => {
      event.preventDefault()
      save(String(new FormData(event.currentTarget).get('value') ?? ''))
      dialog.current?.close()
    }}>
      {rename ? <label>Название страницы<input autoFocus name="value" defaultValue={page.title} /></label>
        : <label>Родительская страница<select autoFocus name="value" defaultValue={page.parentId ?? ''}>
          <option value="">Верхний уровень</option>{candidates.map(item => <option key={item.id} value={item.id}>{titleOf(item)}</option>)}
        </select></label>}
      <button className="button primary small">Сохранить</button>
    </form>
  </dialog>
}
