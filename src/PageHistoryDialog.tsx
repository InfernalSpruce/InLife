import { useEffect, useRef, useState } from 'react'
import { X } from 'lucide-react'
import { DismissibleDialog } from './DismissibleDialog'
import { editorSchema, type NoteBlock } from './editorSchema'
import type { Page } from './model'
import { pageHistoryChanges, type PageHistoryEntry, type PageHistoryProperty } from './pageHistory'

const date = new Intl.DateTimeFormat('ru-RU', { dateStyle: 'medium', timeStyle: 'medium' })
const operations = { added: 'Добавлен', removed: 'Удалён', changed: 'Изменён', moved: 'Перемещён' }
const propertyLabels: Record<PageHistoryProperty, string> = {
  title: 'Название', icon: 'Значок', cover: 'Обложка', coverPosition: 'Положение обложки',
  fullWidth: 'Ширина страницы', smallText: 'Размер текста', font: 'Шрифт', showOutline: 'Оглавление',
}
const kinds: Record<string, string> = {
  paragraph: 'Абзац', heading: 'Заголовок', bulletListItem: 'Элемент списка', numberedListItem: 'Нумерованный пункт',
  checkListItem: 'Чекбокс', table: 'Таблица', image: 'Изображение', video: 'Видео', audio: 'Аудио', file: 'Файл',
  codeBlock: 'Код', quote: 'Цитата', divider: 'Разделитель', listvaPageLink: 'Ссылка на страницу',
  listvaDatabase: 'База данных', listvaSubpage: 'Вложенная страница', listvaCallout: 'Выноска',
  listvaColumn: 'Колонка', listvaColumns: 'Колонки', toggleListItem: 'Сворачиваемый список',
}
function preview(block?: NoteBlock) {
  if (!block) return 'Нет блока'
  const snippets: string[] = []
  function collect(content: unknown) {
    if (snippets.length >= 12) return
    if (typeof content === 'string') { if (content.trim()) snippets.push(content.slice(0, 360)); return }
    if (Array.isArray(content)) { for (const item of content) collect(item); return }
    if (!content || typeof content !== 'object') return
    if ('text' in content) collect(content.text)
    else if ('content' in content) collect(content.content)
    else if ('rows' in content) collect(content.rows)
    else if ('cells' in content) collect(content.cells)
  }
  collect(block.content)
  if (block.props && 'name' in block.props) collect(block.props.name)
  if (block.props && 'caption' in block.props) collect(block.props.caption)
  if (block.props && 'checked' in block.props) snippets.unshift(block.props.checked ? '☑' : '☐')
  const excerpt = snippets.join(' ')
  return (kinds[block.type ?? 'paragraph'] ?? block.type ?? 'Блок') + (excerpt ? ': ' + excerpt.slice(0, 360) + (excerpt.length > 360 ? '…' : '') : '')
}

export function PageHistoryDialog({ page, versions, close, restore }: {
  page: Page
  versions: PageHistoryEntry[]
  close: () => void
  restore: (expected: Page, entry: PageHistoryEntry, blockIds?: string[], properties?: PageHistoryProperty[]) => boolean | Promise<boolean>
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const cancel = useRef<HTMLButtonElement>(null)
  const restoreAll = useRef<HTMLButtonElement>(null)
  const restoreSelected = useRef<HTMLButtonElement>(null)
  const [basis, setBasis] = useState(page)
  const [versionId, selectVersion] = useState('')
  const [selected, setSelected] = useState<string[]>([])
  const [properties, setProperties] = useState<PageHistoryProperty[]>([])
  const selectionCount = selected.length + properties.length
  const [confirm, setConfirm] = useState<'all' | 'selected'>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [stale, setStale] = useState(false)
  const entry = versions.find(item => item.id === versionId) ?? versions[0]
  const changes = entry && pageHistoryChanges(basis, entry, editorSchema.blockSchema)
  const changed = stale || page !== basis
  const affectsShared = changes?.blocks.some(item => item.insideSyncedBlock && selected.includes(item.id))
  const operation = (item: NonNullable<typeof changes>['blocks'][number]) =>
    item.kind === 'moved' && item.contentChanged ? 'Перемещён и изменён' : operations[item.kind]
  const hasChanges = !!changes && (changes.propertiesChanged || changes.requiresFullRestore || changes.blocks.length > 0)

  useEffect(() => { if (!dialog.current?.open) dialog.current?.showModal() }, [])
  useEffect(() => { if (confirm) cancel.current?.focus() }, [confirm])
  function choose(id: string) {
    selectVersion(id); setBasis(page); setSelected([]); setProperties([]); setConfirm(undefined); setError(''); setStale(false)
  }

  function dismissConfirmation() {
    const trigger = confirm === 'selected' ? restoreSelected : restoreAll
    setConfirm(undefined)
    requestAnimationFrame(() => trigger.current?.focus())
  }

  async function apply(blocks?: string[]) {
    if (!entry || busy || changed) return
    setBusy(true); setError('')
    try {
      if (await restore(basis, entry, blocks, blocks ? properties : undefined)) dialog.current?.close()
      else setStale(true)
    } catch { setError('Не удалось восстановить версию.') }
    finally { setBusy(false); setConfirm(undefined) }
  }

  return <DismissibleDialog ref={dialog} onClose={close} className="cloud-dialog page-history-dialog"
    onCancel={event => {
      if (busy || confirm) event.preventDefault()
      if (!busy && confirm) dismissConfirmation()
    }}
    aria-labelledby="page-history-title" aria-describedby="page-history-note">
    <header className="dialog-top">
      <h2 id="page-history-title">История страницы</h2>
      <button type="button" className="icon-button" disabled={busy} aria-label="Закрыть историю"
        onClick={() => dialog.current?.close()}><X size={18}/></button>
    </header>
    <p id="page-history-note">До 25 версий за последние 30 дней. История хранится в этом браузере на этом устройстве.</p>
    {!entry && <p>Сохранённых версий пока нет.</p>}
    {entry && changes && <>
      <label className="page-history-version">Версия до правки
        <select value={entry.id} disabled={busy} onChange={event => choose(event.currentTarget.value)}>
          {versions.map((item, index) => <option key={item.id} value={item.id}>{date.format(item.at)}{index === 0 ? ' (последняя)' : ''}</option>)}
        </select>
      </label>
      {changed && <div className="page-history-refresh">
        <p role="status">Страница или версия изменилась, пока история была открыта.</p>
        <button type="button" className="button secondary small" disabled={busy}
          onClick={() => choose(entry.id)}>Обновить сравнение</button>
      </div>}
      {!hasChanges && <p>Эта версия совпадает с текущей страницей.</p>}
      {!!changes.properties.length && <fieldset className="page-history-changes" disabled={busy || changed || !!confirm}>
        <legend>Свойства страницы</legend>
        <ol>{changes.properties.map(key => <li key={key}>
          <label>
            <input type="checkbox" checked={properties.includes(key)}
              onChange={event => setProperties(keys => event.target.checked ? [...keys, key] : keys.filter(item => item !== key))}/>
            <span>{propertyLabels[key]}</span>
          </label>
          {key === 'title' && <dl><div><dt>В выбранной версии</dt><dd>{entry.snapshot.title || 'Без названия'}</dd></div>
            <div><dt>Сейчас</dt><dd>{basis.title || 'Без названия'}</dd></div></dl>}
        </li>)}</ol>
      </fieldset>}
      {changes.requiresFullRestore && <p>Не все блоки можно сопоставить. Для них доступно только восстановление всей страницы.</p>}
      {!!changes.blocks.length && <fieldset className="page-history-changes" disabled={busy || changed || !!confirm}>
        <legend>Изменения блоков ({changes.blocks.length})</legend>
        <ol>{changes.blocks.map(item => <li key={item.id}>
          <label>
            <input type="checkbox" checked={selected.includes(item.id)} disabled={!item.selectable} aria-label={operation(item) + ': ' + preview(item.before ?? item.after)}
              onChange={event => setSelected(ids => event.target.checked ? [...ids, item.id] : ids.filter(id => id !== item.id))}/>
            <span>{operation(item)}</span>
          </label>
          {item.kind === 'changed' && preview(item.before) === preview(item.after) && <small>{item.contentChanged ? 'Изменение текста не видно в сокращённом предпросмотре.' : 'Изменились оформление или настройки блока.'}</small>}
          {item.kind === 'moved' && item.selectable && <small>{item.contentChanged
            ? 'Содержимое восстановится без перемещения блока.' : 'Блок вернётся на прежнее место без изменений текста.'}</small>}
          {!item.selectable && <small>Доступно только при восстановлении всей страницы.</small>}
          <dl><div><dt>В выбранной версии</dt><dd>{preview(item.before)}</dd></div>
            <div><dt>Сейчас</dt><dd>{preview(item.after)}</dd></div></dl>
        </li>)}</ol>
      </fieldset>}
      {error && <p role="alert" className="error-text">{error}</p>}
      {confirm ? <div className="page-history-confirm">
        <p>{confirm === 'selected' ? 'В выбранных изменениях есть синхро-блок. Откат может изменить и другие страницы, где он используется.'
          : 'Заменить содержимое и свойства страницы выбранной версией? Изменения синхро-блоков могут отразиться и на других страницах.'}</p>
        <div className="page-history-actions">
          <button type="button" ref={cancel} className="button secondary small" disabled={busy} onClick={dismissConfirmation}>Отмена</button>
          <button type="button" className="button primary small" disabled={busy || changed} onClick={() => void apply(confirm === 'selected' ? selected : undefined)}>Да, восстановить</button>
        </div>
      </div> : <div className="page-history-actions">
        <button type="button" ref={restoreAll} className="button secondary small" disabled={busy || changed || !hasChanges}
          onClick={() => setConfirm('all')}>Восстановить страницу</button>
        <button type="button" ref={restoreSelected} className="button primary small" disabled={busy || changed || !selectionCount}
          onClick={() => affectsShared ? setConfirm('selected') : void apply(selected)}>Восстановить выбранное{selectionCount ? ' (' + selectionCount + ')' : ''}</button>
      </div>}
    </>}
  </DismissibleDialog>
}
