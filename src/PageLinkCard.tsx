import { useId, useRef, useState } from 'react'
import { AlignLeft, Check, PanelRight, PencilLine, Square, X } from 'lucide-react'
import { blockColors } from './blockColors'
import type { PageLinkStyle } from './editorSchema'
import { IconPicker, itemIcon } from './IconPicker'
import { titleOf, type Page } from './model'
import { PageCoverPreview } from './PageMedia'
import { useAnchoredPopover } from './useAnchoredPopover'
import { pageDragType } from './pageMove'

const formats = [
  ['row', 'Строка', AlignLeft], ['medium', 'Широкая строка', PanelRight], ['card', 'Карточка', Square],
] as const

export function PageLinkSettings({ style, hasCover, change, chooseFormat }: {
  style: PageLinkStyle; hasCover: boolean; chooseFormat?: boolean; change: (props: Partial<PageLinkStyle>) => void
}) {
  const format = style.appearance === 'medium' ? 'medium' : 'card'
  const isCard = style.appearance !== 'row'
  const canDim = isCard && hasCover && style.showCover
  return <div className="block-link-style">
    {chooseFormat && <div className="mobile-link-formats" role="group" aria-label="Вид ссылки">
      {formats.map(([value, name, Glyph]) => <button type="button" className="block-action" key={value}
        aria-pressed={(style.appearance || 'row') === value} onClick={() => change({ appearance: value })}>
        <Glyph size={16}/> {name} {(style.appearance || 'row') === value && <Check className="tail" size={14}/>}
      </button>)}
    </div>}
    {isCard && <fieldset className="page-link-layout">
      <legend>Оформление</legend>
      <div className="link-layout-options">{([['split', 'Стандартное'], ['cover', 'На обложке']] as const).map(([id, name]) =>
        <button key={id} type="button" aria-pressed={(style.coverLayout ?? 'split') === id}
          onClick={() => change({ coverLayout: id })}>
          <span className="link-layout-preview" data-layout={id} data-format={format} aria-hidden="true">
            <i className="preview-cover"/><i className="preview-icon"/><span><i/><i/></span>
          </span>{name}
        </button>)}</div>
    </fieldset>}
    <label>Иконка страницы
      <input type="checkbox" checked={style.showIcon} onChange={event => change({ showIcon: event.target.checked })}/>
    </label>
    {isCard && <>
      <label>Обложка
        <input type="checkbox" checked={style.showCover} onChange={event => change({ showCover: event.target.checked })}/>
      </label>
      <label className="link-dim-control">Затемнение
        <input type="checkbox" checked={!!style.dimCover} disabled={!canDim} onChange={event => change({ dimCover: event.target.checked })}/>
      </label>
      <div className="link-color-control"><span>Цвет карточки</span>
        <div className="link-style-colors" role="group" aria-label="Цвет карточки">
          {Object.entries(blockColors).map(([color, name]) => <button key={color} type="button" title={name} aria-label={name}
            aria-pressed={(style.cardColor || 'default') === color} data-link-tone={color}
            onClick={() => change({ cardColor: color })}>{(style.cardColor || 'default') === color && <Check size={12}/>}</button>)}
        </div>
      </div>
      <label className="link-style-description">Описание
        <input value={style.description ?? ''} maxLength={240} placeholder="Свой текст"
          onChange={event => change({ description: event.target.value })}/>
      </label>
    </>}
  </div>
}

export function PageLinkCard({ page, style, href, navigate, change, updateIcon, movePage }: {
  page: Page; style: PageLinkStyle; href: string; navigate?: () => void; movePage?: (id: string) => void;
  change?: (props: Partial<PageLinkStyle>) => void; updateIcon?: (icon: string) => void
}) {
  const id = useId()
  const trigger = useRef<HTMLButtonElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  useAnchoredPopover(trigger, panel, 'end', true)
  const [pageDrop, setPageDrop] = useState(false)
  const format = style.appearance === 'card' || style.appearance === 'medium' ? style.appearance : 'row'
  const cover = format !== 'row' && style.showCover ? page.cover : undefined
  const layout = style.coverLayout === 'cover' ? 'cover' : 'split'
  const title = titleOf(page)
  const Icon = itemIcon(page.icon)
  const size = format === 'row' ? 17 : 36
  return <div className="page-link-block" data-link-format={format} data-page-drop-target={movePage ? page.id : undefined}
    data-block-page-drop={pageDrop ? '' : undefined} onDragOver={event => {
      if (!movePage || !event.dataTransfer.types.includes(pageDragType)) return
      event.preventDefault(); event.dataTransfer.dropEffect = 'move'; setPageDrop(true)
    }} onDragLeave={event => {
      if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) setPageDrop(false)
    }} onDrop={event => {
      const source = event.dataTransfer.getData(pageDragType)
      if (!movePage || !source) return
      event.preventDefault(); event.stopPropagation(); setPageDrop(false); movePage(source)
    }}>
    <div className={'embedded-page-link link-' + format} data-link-layout={layout}
      data-link-tone={format === 'row' ? undefined : style.cardColor} data-link-cover={!!cover}>
      {format !== 'row' && <div className="page-link-art" data-link-dim={!!cover && !!style.dimCover}>
        {cover && <PageCoverPreview value={cover} position={page.coverPosition}/>}
      </div>}
      <div className="page-link-main">
        {(format !== 'row' || style.showIcon) && <span className="page-link-icon-slot">
          {style.showIcon && (updateIcon ? <IconPicker value={page.icon} fallback="file" className="inline-page-icon"
            label={'Изменить иконку страницы «' + title + '»'} size={size} onChange={updateIcon}/>
            : <Icon size={size} aria-hidden="true"/>)}
        </span>}
        <div className="page-link-copy">
          <a className="page-link-title" href={href} onClick={navigate ? event => {
            if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return
            event.preventDefault()
            navigate()
          } : undefined}>{style.label || title}</a>
          {format !== 'row' && style.description && <small>{style.description}</small>}
        </div>
      </div>
    </div>
    {change && <>
      <div className="page-link-toolbar" role="group" aria-label="Действия ссылки" data-export-control>
        <button ref={trigger} type="button" aria-label="Настройка стиля" title="Настройка стиля" popoverTarget={id}
          aria-haspopup="dialog"><PencilLine size={15}/></button>
        {formats.map(([value, name, Glyph]) => <button type="button" key={value} aria-label={name} title={name}
          aria-pressed={format === value} onClick={() => change({ appearance: value })}><Glyph size={16}/></button>)}
      </div>
      <div ref={panel} id={id} className="popup page-link-style-popover" popover="auto" data-export-control role="dialog" aria-label="Настройка стиля">
        <header><h2>Настройка стиля</h2><button className="icon-button" type="button" aria-label="Закрыть"
          popoverTarget={id} popoverTargetAction="hide"><X size={15}/></button></header>
        <PageLinkSettings style={style} hasCover={!!page.cover} change={change}/>
      </div>
    </>}
  </div>
}
