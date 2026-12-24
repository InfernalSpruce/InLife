import { useAnchoredPopover } from './useAnchoredPopover'
import { DismissibleDialog } from './DismissibleDialog'
import { EmojiArtwork, EmojiCatalog } from './EmojiCatalog'
import { createPortal } from 'react-dom'
import { ArrowUpRight, AtSign, Binary, CircleChevronDown, ClockPlus, ExternalLink, Phone, Sigma, UserPlus, UserPen, Workflow, History, MousePointer2 } from 'lucide-react'
import { ImageAsset, ImageSourceForm } from './PageMedia'
import { useLayoutEffect, useRef, useState, type ComponentType } from 'react'
import { Activity, Backpack, Bike, Bird, Bug, Calculator, Cat, Coffee, Compass, Crown, Dices, Dog, Film, Flower2, Gamepad2, Gift, Glasses, Headphones, KeyRound, Landmark, Laptop, LockKeyhole, Megaphone, Moon, Mountain, Paintbrush, Palette, Puzzle, Rocket, Ship, ShoppingBasket, ShoppingCart, Sun, Telescope, TreePine, Trophy, Umbrella, Utensils, Video, Watch, Waves, Wrench, Zap } from 'lucide-react'
import { Archive, Bell, BookOpen, Bookmark, Briefcase, CalendarDays, Camera, CheckSquare, CircleDot, Clock, Code, FileText, Flag, FolderClosed, Globe, GraduationCap, Hash, Heart, House, Image, Leaf, Lightbulb, Link, List, Mail, MapPin, Music, NotebookPen, Paperclip, Pen, Plane, Search, Settings, ShoppingBag, Sparkles, Star, Table2, Tag, Target, Type, User, Wallet, X } from 'lucide-react'

const icons = {
  select: [CircleChevronDown, 'Выбор'], person: [User, 'Человек'], files: [Paperclip, 'Файлы'],
  url: [ExternalLink, 'Веб-адрес'], email: [AtSign, 'Адрес почты'], phone: [Phone, 'Телефон'],
  relation: [ArrowUpRight, 'Связь'], rollup: [Workflow, 'Сводка'], formula: [Sigma, 'Формула'],
  id: [Binary, 'ID'], button: [MousePointer2, 'Кнопка'], 'created-at': [ClockPlus, 'Создано'],
  'created-by': [UserPlus, 'Автор'], 'edited-at': [History, 'Изменено'], 'edited-by': [UserPen, 'Редактор'],
  home: [House, 'Дом'], file: [FileText, 'Документ'], book: [BookOpen, 'Книга'],
  folder: [FolderClosed, 'Папка'], sparkles: [Sparkles, 'Идеи'], table: [Table2, 'Таблица'],
  text: [Type, 'Текст'], number: [Hash, 'Число'], date: [CalendarDays, 'Дата'],
  checkbox: [CheckSquare, 'Задача'], status: [CircleDot, 'Статус'], archive: [Archive, 'Архив'],
  bell: [Bell, 'Напоминание'], bookmark: [Bookmark, 'Закладка'], work: [Briefcase, 'Работа'],
  camera: [Camera, 'Камера'], clock: [Clock, 'Время'], code: [Code, 'Код'], flag: [Flag, 'Флаг'],
  globe: [Globe, 'Мир'], school: [GraduationCap, 'Учёба'], heart: [Heart, 'Сердце'],
  image: [Image, 'Изображение'], leaf: [Leaf, 'Лист'], idea: [Lightbulb, 'Лампочка'],
  link: [Link, 'Ссылка'], list: [List, 'Список'], mail: [Mail, 'Почта'], map: [MapPin, 'Место'],
  music: [Music, 'Музыка'], journal: [NotebookPen, 'Дневник'], clip: [Paperclip, 'Вложение'],
  pen: [Pen, 'Ручка'], plane: [Plane, 'Поездка'], settings: [Settings, 'Настройки'],
  shopping: [ShoppingBag, 'Покупки'], star: [Star, 'Звезда'], tag: [Tag, 'Метка'],
  target: [Target, 'Цель'], user: [User, 'Человек'], wallet: [Wallet, 'Бюджет'],
  abacus: [Calculator, 'Калькулятор'], activity: [Activity, 'Активность'], backpack: [Backpack, 'Рюкзак'],
  bank: [Landmark, 'Банк'], basket: [ShoppingBasket, 'Корзина'], bike: [Bike, 'Велосипед'], bird: [Bird, 'Птица'],
  bolt: [Zap, 'Молния'], brush: [Paintbrush, 'Кисть'], bug: [Bug, 'Жук'], cat: [Cat, 'Кот'], coffee: [Coffee, 'Кофе'],
  compass: [Compass, 'Компас'], crown: [Crown, 'Корона'], dice: [Dices, 'Кости'], dog: [Dog, 'Собака'],
  film: [Film, 'Кино'], flower: [Flower2, 'Цветок'], game: [Gamepad2, 'Игры'], gift: [Gift, 'Подарок'],
  glasses: [Glasses, 'Очки'], headphones: [Headphones, 'Наушники'], key: [KeyRound, 'Ключ'], laptop: [Laptop, 'Ноутбук'],
  lock: [LockKeyhole, 'Замок'], megaphone: [Megaphone, 'Мегафон'], moon: [Moon, 'Луна'], mountain: [Mountain, 'Горы'],
  palette: [Palette, 'Палитра'], puzzle: [Puzzle, 'Пазл'], rocket: [Rocket, 'Ракета'], ship: [Ship, 'Корабль'],
  shoppingcart: [ShoppingCart, 'Покупки в корзине'], sun: [Sun, 'Солнце'], telescope: [Telescope, 'Телескоп'],
  tool: [Wrench, 'Инструмент'], tree: [TreePine, 'Ель'], trophy: [Trophy, 'Кубок'], utensils: [Utensils, 'Еда'],
  umbrella: [Umbrella, 'Зонт'], video: [Video, 'Видео'], waves: [Waves, 'Волны'], watch: [Watch, 'Часы'],
} as const

type ItemIconProps = { size?: number | string; 'aria-hidden'?: boolean | 'true' | 'false' }
const emojiIcons = new Map<string, ComponentType<ItemIconProps>>()

export function itemIcon(name: string | undefined, fallback: keyof typeof icons = 'file'): ComponentType<ItemIconProps> {
  if (name && Object.hasOwn(icons, name)) return icons[name as keyof typeof icons][0]
  if (name?.startsWith('image:')) {
    const existing = emojiIcons.get(name)
    if (existing) return existing
    const Asset = ({ size }: ItemIconProps) => <span className="asset-icon" aria-hidden="true" style={{ width: size, height: size }}><ImageAsset source={name.slice(6)} /></span>
    emojiIcons.set(name, Asset)
    return Asset
  }
  if (!name || name.length > 32 || !/[\p{Extended_Pictographic}\p{Regional_Indicator}\u20e3]/u.test(name)) return icons[fallback][0]
  const existing = emojiIcons.get(name)
  if (existing) return existing
  const Emoji = ({ size, 'aria-hidden': hidden }: ItemIconProps) =>
    <EmojiArtwork emoji={name} hidden={hidden} size={size} />
  emojiIcons.set(name, Emoji)
  return Emoji
}

export function IconPicker({ value, fallback, label, onChange, className, size, portal = false, anchored = false, allowImage = true, defaultIcon, onReset }: {
  value?: string
  fallback: keyof typeof icons
  defaultIcon?: ComponentType<ItemIconProps>
  onReset?: () => void
  label: string
  onChange: (value: string) => void
  className?: string
  size?: number
  portal?: boolean
  anchored?: boolean
  allowImage?: boolean
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const popup = useRef<HTMLDivElement>(null)
  useAnchoredPopover(trigger, popup)
  const [query, setQuery] = useState('')
  const [tab, setTab] = useState<'icons' | 'emoji' | 'image'>('icons')
  const [open, setOpen] = useState(false)
  useLayoutEffect(() => {
    const panel = anchored ? popup.current : dialog.current
    if (!open || !panel) return
    if (anchored) { if (!panel.matches(':popover-open')) panel.showPopover({ source: trigger.current ?? undefined }) }
    else if (!dialog.current?.open) dialog.current?.showModal()
    panel.querySelector<HTMLInputElement>('input[placeholder="Поиск эмодзи"], input[aria-label="Поиск иконок"]')?.focus({ preventScroll: true })
  }, [open, tab, anchored])
  const Icon = !value && defaultIcon ? defaultIcon : itemIcon(value, fallback)
  const close = () => {
    if (anchored) { popup.current?.hidePopover(); trigger.current?.focus({ preventScroll: true }) }
    else dialog.current?.close()
  }
  const select = (value: string) => { onChange(value); close() }
  const results = Object.entries(icons).filter(([id, [, name]]) =>
    (id + ' ' + name).toLocaleLowerCase('ru').includes(query.trim().toLocaleLowerCase('ru')))
  const content = (
    <>
      <div className="dialog-top">
        <h2>Выбрать иконку</h2>
        <button type="button" className="icon-button" aria-label="Закрыть" onClick={close}><X size={18} /></button>
      </div>
      <div className="media-tabs">
        <button type="button" aria-pressed={tab === 'emoji'} onClick={() => { setTab('emoji'); setQuery('') }}>Эмодзи</button>
        <button type="button" aria-pressed={tab === 'icons'} onClick={() => { setTab('icons'); setQuery('') }}>Иконки</button>
        {allowImage && <button type="button" aria-pressed={tab === 'image'} onClick={() => setTab('image')}>Изображение</button>}
      </div>
      {open && (tab === 'image' ? <ImageSourceForm choose={source => select('image:' + source)} /> : tab === 'emoji' ? <EmojiCatalog value={value} select={select} /> : <>
        <label className="icon-search"><Search size={16} aria-hidden="true" />
          <input aria-label="Поиск иконок" placeholder="Поиск" autoFocus value={query} onChange={event => setQuery(event.target.value)} />
        </label>
        <div className="icon-picker-results">
          <div className="icon-grid">{results.map(([id, [Choice, name]]) =>
            <button type="button" key={id} title={name} aria-label={name} aria-pressed={id === (value ?? (defaultIcon ? undefined : fallback))}
              onClick={() => select(id)}><Choice size={21} aria-hidden="true" /></button>)}</div>
        </div>
        {!results.length && <p>Совпадений нет.</p>}
      </>)}
      {value && onReset && <button className="button ghost small" type="button" onClick={() => { onReset(); close() }}>Сбросить иконку</button>}
      {!defaultIcon && value && value !== fallback && <button className="button ghost small" type="button" onClick={() => select(fallback)}>Сбросить иконку</button>}
    </>
  )
  const modal = <DismissibleDialog ref={dialog} className="cloud-dialog icon-dialog" aria-label={label} onClose={() => setOpen(false)}>{content}</DismissibleDialog>
  return <>
    <button ref={trigger} type="button" aria-expanded={anchored ? open : undefined} aria-haspopup="dialog" className={className ?? 'field-icon-button'} aria-label={label} title={label}
      onClick={() => {
        setQuery(''); setTab('emoji'); setOpen(true)
        if (anchored && !popup.current?.matches(':popover-open')) popup.current?.showPopover({ source: trigger.current ?? undefined })
      }}>
      <Icon size={size ?? (className ? 29 : 15)} aria-hidden="true" />
    </button>
    {anchored ? <div ref={popup} popover="auto" role="dialog" className="cloud-dialog icon-dialog anchored-icon-picker" aria-label={label}
      onBeforeToggle={event => { if (event.newState === 'closed') setOpen(false) }}>{open && content}</div>
      : open && (portal ? createPortal(modal, document.body) : modal)}
  </>
}

