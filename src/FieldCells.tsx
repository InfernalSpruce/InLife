import { ArrowUpRight, Paperclip, Plus, X } from 'lucide-react'
import { useRef, useState, type ReactNode } from 'react'
import { decodeFile, fieldDisplayValue, formattedNumber, visibleRelationPage, type FieldContext } from './fieldValues'
import { relationPageIds, titleOf, type Cell, type Field, type Page } from './model'
import { resolveFile, uploadFile } from './storage'
import { normalizeSearch } from './workspaceSearch'
import { Picker } from './CellPickers'

function CellMenu({ name, caption, renderPanel }: { name: string; caption: string; renderPanel: () => ReactNode }) {
  return <Picker label={name} preview={<><span>{caption}</span><Plus size={14}/></>}
    renderPanel={() => <div className="field-cell-menu">{renderPanel()}</div>}/>
}

export function RelationCell({ field, value, context, update }: { field: Field; value?: Cell; context?: FieldContext; update: (value: Cell) => void }) {
  const [query, setQuery] = useState('')
  const ids = relationPageIds(value)
  const selectedIds = new Set(ids)
  const target = context?.databases.find(item => item.id === field.targetDatabaseId)
  if (!context || !target) return <span className="cell-placeholder">{field.targetDatabaseId
    ? 'Связанная база недоступна' : 'Выберите связанную базу в настройках поля'}</span>
  const selected = [...selectedIds].flatMap(id => {
    const page = visibleRelationPage(context, id)
    return page ? [page] : []
  })
  return <CellMenu name={field.name} caption={selected.map(titleOf).join(', ') || 'Добавить связь'} renderPanel={() => {
    const needle = normalizeSearch(query.trim())
    const pinned = needle ? [] : selected
    const filtered: Page[] = []
    const seen = new Set(pinned.map(page => page.id))
    for (const row of target.rows) {
      const page = visibleRelationPage(context, row.pageId)
      if (!page || seen.has(page.id) || !normalizeSearch(titleOf(page)).includes(needle)) continue
      seen.add(page.id)
      filtered.push(page)
      if (filtered.length === 61) break
    }
    const results = [...pinned, ...filtered.slice(0, 60)]
    return <>
    <input type="search" aria-label="Найти запись" placeholder="Найти запись" value={query} onChange={event => setQuery(event.target.value)} />
    {results.map(page => <button key={page.id} className="view-menu-item" type="button"
      aria-pressed={selectedIds.has(page.id)} onClick={() => update(selectedIds.has(page.id) ? ids.filter(id => id !== page.id) : [...ids, page.id])}>{titleOf(page)}</button>)}
    {!results.length && <p className="share-note">Записи не найдены.</p>}
    {filtered.length > 60 && <p className="share-note">Уточните запрос, чтобы увидеть остальные записи.</p>}
    </>
  }} />
}

export function FilesCell({ field, value, scope, update }: { field: Field; value?: Cell; scope?: string; update: (value: Cell) => void }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const files = Array.isArray(value) ? value : typeof value === 'string' && value ? [value] : []
  const current = useRef(files)
  const accepts = field.fileType === 'pdf' ? 'application/pdf,.pdf' : field.fileType ? field.fileType + '/*' : undefined
  current.current = files
  if (!scope) return null
  return <CellMenu name={field.name} caption={files.length ? files.map(value => decodeFile(value).name).join(', ') : 'Добавить файлы'} renderPanel={() => <>
    {files.map((value, index) => {
      const { name, source } = decodeFile(value)
      return <div className="linked-file-row" key={value + index}>
        <button className="view-menu-item" type="button" onClick={async () => {
          setError('')
          try {
            const url = /^listva-(file|chunks):/.test(source) ? await resolveFile(scope, source) : /^https?:\/\//i.test(source) ? source : undefined
            if (!url) throw new Error()
            const link = document.createElement('a')
            link.href = url; link.target = '_blank'; link.rel = 'noopener noreferrer'
            if (/^listva-(file|chunks):/.test(source)) link.download = name
            link.click()
          } catch { setError('Не удалось открыть файл.') }
        }}><Paperclip size={14}/><span>{name}</span></button>
        <button type="button" className="icon-button" disabled={busy} aria-label={'Убрать «' + name + '»'}
          onClick={() => update(files.filter((_, position) => position !== index))}><X size={14}/></button>
      </div>
    })}
    <label className="file-cell-upload">{busy ? 'Загрузка…' : 'Загрузить файлы'}<input type="file" accept={accepts} multiple disabled={busy} onChange={async event => {
      const selected = [...(event.currentTarget.files ?? [])]
      event.currentTarget.value = ''
      if (!selected.length) return
      setError(''); setBusy(true)
      const allowed = selected.filter(file => !field.fileType || (field.fileType === 'pdf'
        ? file.type === 'application/pdf' || /\.pdf$/i.test(file.name)
        : file.type.startsWith(field.fileType + '/')))
      const results = await Promise.allSettled(allowed.map(async file => JSON.stringify({ name: file.name, source: await uploadFile(scope, file) })))
      const uploaded = results.flatMap(result => result.status === 'fulfilled' ? [result.value] : [])
      if (uploaded.length) update([...current.current, ...uploaded])
      if (allowed.length !== selected.length) setError('Файлы другого типа пропущены.')
      if (uploaded.length !== results.length) setError('Некоторые файлы не загрузились.')
      setBusy(false)
    }}/></label>
    {error && <p role="alert" className="share-note">{error}</p>}
  </>} />
}

export function NumberCell({ field, value, update }: { field: Field; value?: Cell; update: (value: Cell) => void }) {
  const [draft, setDraft] = useState<string>()
  const plain = (!field.numberFormat && field.decimals === undefined) || typeof value !== 'number'
  return <input aria-label={field.name} title={field.description} type="text" inputMode="decimal"
    value={draft ?? (plain ? String(value ?? '') : formattedNumber(value, field))} placeholder={field.placeholder || '—'}
    onFocus={() => setDraft(String(value ?? ''))} onBlur={() => setDraft(undefined)} onChange={event => {
      const next = event.target.value
      if (!/^[+-]?\d*(?:[.,]\d*)?(?:[eE][+-]?\d*)?$/.test(next)) return
      setDraft(next)
      if (!next) update('')
      else if (/^[+-]?(?:\d+(?:[.,]\d*)?|[.,]\d+)(?:[eE][+-]?\d+)?$/.test(next)) {
        const number = Number(next.replace(',', '.'))
        if (Number.isFinite(number)) update(number)
      }
    }}/>
}

export function ComputedCell({ field, context }: { field: Field; context?: FieldContext }) {
  if (field.kind === 'button') return context?.open
    ? <button className="cell-picker-trigger" type="button" onClick={context.open}><ArrowUpRight size={14}/> {field.buttonLabel || 'Открыть запись'}</button> : null
  const value = context && fieldDisplayValue(field, context)
  const display = typeof value === 'number' ? formattedNumber(value, field) : String(value ?? '—')
  return <span className="computed-cell" title={display}>{display}</span>
}
