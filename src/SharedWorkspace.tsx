import { blockPath } from './blockReferences'
import { PageLinkCard } from './PageLinkCard'
import { useMemo, useState } from 'react'
import { DatabaseTable, EditableCell } from './DatabaseTable'
import { Editor } from './Editor'
import { itemIcon } from './IconPicker'
import { PageCoverPreview } from './PageMedia'
import { changeWorkspaceOption, createPage, newRecordCells, removeFieldOption, statusOptions, titleOf, type Database, type Page } from './model'
import { blockPlacements } from './editorSchema'
import { Download } from 'lucide-react'
import type { PublishedDocument } from './sharedDocument'
import { clearViewLink, linkedViewId } from './viewLinks'
import { duplicateRecords } from './recordCopies'
import { changeDatabaseField, deleteWorkspaceField } from './relationCleanup'
import { pageBranch } from './publicationTree'
import { usePageViews, readPagePreference, rememberPagePreference } from './pageViewState'

export function SharedWorkspace({ source, id, token, theme }: { source: PublishedDocument; id: string; token: string; theme: 'light' | 'dark' }) {
  const [workspace, change] = useState(source)
  const pages = useMemo(() => new Map(workspace.pages.map(page => [page.id, page])), [workspace.pages])
  const page = id ? pages.get(id) : pages.get(source.root)
  const tree = useMemo(() => pageBranch(workspace.pages, source.root), [workspace.pages, source.root])
  const viewScope = 'shared:' + source.root
  const [treeOpen, setTreeOpen] = useState(() => readPagePreference(viewScope, 'tree') !== 'false')
  const [checked, setChecked] = useState<Record<string, boolean>>({})
  const activeViews = usePageViews(viewScope)
  const [reveal, setReveal] = useState<{ pageId: string; path: number[] }>()
  const navigate = (id: string, block?: string) => {
    const target = pages.get(id)
    if (!target) return
    const path = block && blockPath(target.blocks, block)
    setReveal(path ? { pageId: id, path } : undefined)
    location.hash = encodeURIComponent(id)
  }
  const updateDatabase = (id: string, update: (database: Database) => Database) => change(current => ({
    ...current, databases: current.databases.map(database => database.id === id ? update(database) : database),
  }))
  const updatePage = (id: string, update: (page: Page) => Page) => change(current => ({
    ...current, pages: current.pages.map(page => page.id === id ? update(page) : page),
  }))
  if (!page) return <div className="shared-unavailable"><h1>Страница недоступна</h1><a href={'#' + encodeURIComponent(source.root)}>К опубликованной странице</a></div>
  const placements = blockPlacements(page.blocks)
  const parents: Page[] = []
  for (let parent = page.parentId; parent && parent !== page.id && !parents.some(item => item.id === parent);) {
    const item = pages.get(parent)
    if (!item) break
    parents.unshift(item)
    parent = item.parentId
  }
  const fallback = workspace.databases.find(database => database.rows.some(row => row.pageId === page.id))
  const row = fallback?.rows.find(row => row.pageId === page.id)
  const PageIcon = itemIcon(page.icon)

  function renderDatabase(id: string) {
    const database = workspace.databases.find(item => item.id === id)
    if (!database || !page) return null
    const linkedViews = page.linkedViews?.[id]
    const placement = page.id + '/' + id
    const explicitView = linkedViewId(placement)
    const allowedViews = linkedViews ?? database.views
    const authoredViews = source.pages.find(item => item.id === page.id)?.linkedViews?.[id]
      ?? source.databases.find(item => item.id === id)?.views
    const canCopyView = (viewId: string) => authoredViews?.length ? authoredViews.some(view => view.id === viewId) : viewId === 'default'
    const remembered = activeViews.active(placement)
    const activeView = allowedViews?.some(view => view.id === explicitView) ? explicitView
      : allowedViews?.some(view => view.id === remembered) ? remembered : undefined
    const removeRows = (pageIds: string[]) => updateDatabase(id, current => ({
      ...current, rows: current.rows.filter(row => !pageIds.includes(row.pageId)),
    }))
    const setCells = (rowId: string, cells: Record<string, import('./model').Cell>) => updateDatabase(id, current => ({
      ...current, rows: current.rows.map(row => row.id === rowId ? { ...row, cells: { ...row.cells, ...cells } } : row),
    }))
    return <DatabaseTable key={placement} database={linkedViews ? { ...database, views: linkedViews } : database}
      databases={workspace.databases} pages={pages} scope="local" openPage={navigate}
      viewId={activeView} selectView={viewId => {
        clearViewLink(placement)
        activeViews.select(placement, viewId)
      }}
      allowCsv={source.presentation.download} canCopyView={canCopyView} copyView={viewId => {
        const url = new URL(location.href)
        url.hash = encodeURIComponent(page.id)
        url.searchParams.set('view', placement + '/' + viewId)
        void navigator.clipboard.writeText(url.href).catch(() => undefined)
      }}
      rename={name => updateDatabase(id, current => ({ ...current, name }))}
      updateViews={update => linkedViews ? updatePage(page.id, current => ({
        ...current, linkedViews: { ...current.linkedViews, [id]: update(current.linkedViews?.[id]) },
      })) : updateDatabase(id, current => ({ ...current, views: update(current.views) }))}
      addRow={(cells = {}, title = '', _template, parentRowId, afterRowId) => {
        const record = createPage(null, title)
        const row = { id: crypto.randomUUID(), pageId: record.id, cells: newRecordCells(database.fields, cells), parentRowId }
        change(current => ({
          ...current, pages: [...current.pages, record], databases: current.databases.map(database => {
            if (database.id !== id) return database
            const rows = [...database.rows]
            const after = rows.findIndex(item => item.id === afterRowId)
            rows.splice(after < 0 ? rows.length : after + 1, 0, row)
            return { ...database, rows }
          }),
        }))
        return record.id
      }}
      renameRow={(id, title) => updatePage(id, page => ({ ...page, title }))}
      allowsRecordAction={(row, action) => action !== 'side'
        && ((action !== 'copy' && action !== 'tab') || source.pages.some(item => item.id === row.pageId))}
      recordAction={(row, action) => {
        if (action === 'trash') removeRows([row.pageId])
        else if (action === 'open') navigate(row.pageId)
        else if (action === 'copy' || action === 'tab') {
          const url = new URL(location.href)
          url.searchParams.delete('view')
          url.hash = encodeURIComponent(row.pageId)
          if (action === 'tab') window.open(url.href, '_blank', 'noopener,noreferrer')
          else void navigator.clipboard.writeText(url.href).catch(() => undefined)
        }
      }} duplicateRecords={pageIds => change(current => duplicateRecords(current, id, pageIds))} trashRecords={removeRows}
      updateTitleIcon={titleIcon => updateDatabase(id, current => ({ ...current, titleIcon }))}
      updateTitleName={titleFieldName => updateDatabase(id, current => ({ ...current, titleFieldName }))}
      addField={(name, kind, sourceId) => {
        const fieldId = crypto.randomUUID()
        updateDatabase(id, current => ({
          ...current, fields: [...current.fields, { ...current.fields.find(field => field.id === sourceId), id: fieldId, name, kind }],
          rows: sourceId ? current.rows.map(row => {
            const value = sourceId === 'title' ? titleOf(pages.get(row.pageId)) : row.cells[sourceId]
            return value === undefined ? row : { ...row, cells: { ...row.cells, [fieldId]: value } }
          }) : current.rows,
        }))
        return fieldId
      }} deleteField={fieldId => change(current => deleteWorkspaceField(current, id, fieldId))} removeOption={(fieldId, option) => updateDatabase(id, current => removeFieldOption(current, fieldId, option))}
      optionActions={{
        change: (field, previous, name, color) => change(current => changeWorkspaceOption(current, id, field.id, previous, name, color)),
        remove: (field, option) => updateDatabase(id, current => removeFieldOption(current, field.id, option)),
        reorder: ({ id: fieldId }, source, target) => updateDatabase(id, current => ({
          ...current, fields: current.fields.map(field => {
            if (field.id !== fieldId) return field
            const options = [...statusOptions(field)]
            const from = options.indexOf(source)
            const to = options.indexOf(target)
            if (from < 0 || to < 0 || from === to) return field
            options.splice(from, 1)
            options.splice(to, 0, source)
            return { ...field, options }
          }),
        })),
      }}
      updateField={(idOfField, update) => updateDatabase(id, current => changeDatabaseField(current, idOfField, update))} updateCell={(row, field, value) => setCells(row.id, { [field.id]: value })}
      moveRow={(row, cells) => setCells(row.id, cells)} />
  }

  const headings = page.blocks.filter(block => block.type === 'heading' && block.id)
  const blockId = (id: string) => 'share-' + token + '-' + page.id + '-' + id
  const checkKeys = new Map<string, string>()
  const savedChecks: Record<string, boolean> = {}
  const withLocalIds = (blocks: Page['blocks'], parent = ''): Page['blocks'] => blocks.map((block, index) => {
    const path = parent + '/' + index
    const id = blockId(block.id ?? path)
    const children = block.children && withLocalIds(block.children, path)
    if (block.type === 'checkListItem' && source.pages.some(item => item.id === page.id)) {
      const key = page.id + '/check:' + (block.id ?? path)
      checkKeys.set(id, key)
      const value = readPagePreference(viewScope, key)
      if (value === 'true' || value === 'false') savedChecks[id] = value === 'true'
    }
    return block.type === 'checkListItem' ? { ...block, type: 'listvaSharedCheck', id, children }
      : { ...block, id, children }
  })
  const linkedBlock = new URLSearchParams(location.search).get('block')
  const linkedBlockPath = linkedBlock && blockPath(page.blocks, linkedBlock)
  const initialReveal = linkedBlockPath ? { path: linkedBlockPath } : null
  const editorPage = { ...page, blocks: page.blocks.length ? withLocalIds(page.blocks) : [{ type: 'paragraph' as const }] }
  async function download() {
    if (!page) return
    const { exportFile } = await import('./pageExport')
    const { blob, name } = await exportFile('md', { schema: 1, pages: [...pages.values()], databases: workspace.databases }, page, false, 'local')
    const href = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = href
    link.download = name
    link.click()
    setTimeout(() => URL.revokeObjectURL(href), 30_000)
  }
  return <div className={source.presentation.tree && tree.length ? 'shared-with-tree' : undefined}>
    {source.presentation.tree && !!tree.length && <aside className="shared-tree">
      <button type="button" className="button ghost small" aria-expanded={treeOpen} onClick={() => {
        const next = !treeOpen
        setTreeOpen(next)
        rememberPagePreference(viewScope, 'tree', String(next))
      }}>
        {treeOpen ? 'Свернуть дерево страниц' : 'Показать дерево страниц'}
      </button>
      {treeOpen && <nav aria-label="Дерево страниц">
        <a aria-current={page.id === source.root ? 'page' : undefined} href={'#' + encodeURIComponent(source.root)}>{titleOf(pages.get(source.root))}</a>
        {tree.map(({ page: child, depth }) => <a key={child.id} style={{ paddingInlineStart: 10 + Math.min(depth + 1, 8) * 13 }}
          aria-current={page.id === child.id ? 'page' : undefined} href={'#' + encodeURIComponent(child.id)}>{titleOf(child)}</a>)}
      </nav>}
    </aside>}
    <article className={'content shared-document' + (page.fullWidth ? ' content-wide' : '') + (page.smallText ? ' content-small' : '')} data-page-font={page.font}>
    {page.cover && <PageCoverPreview value={page.cover} position={page.coverPosition}/>}
    {!!parents.length && (source.presentation.path ? <nav className="shared-path" aria-label="Путь к странице">
      {parents.map(parent => <a key={parent.id} href={'#' + encodeURIComponent(parent.id)}>{titleOf(parent)}</a>)}
      </nav> : <a href={'#' + encodeURIComponent(parents.at(-1)!.id)}>На уровень выше</a>)}
    {!parents.length && page.id !== source.root && <a href={'#' + encodeURIComponent(source.root)}>К опубликованной странице</a>}
    <header className="shared-title"><PageIcon size={34} aria-hidden="true"/><h1>{titleOf(page)}</h1>
      {source.presentation.download && <button className="button secondary small" type="button" onClick={() => void download()}>
        <Download size={15}/> Скачать Markdown
      </button>}
    </header>
    {row && fallback && <section className="record-properties" aria-label="Свойства записи">
      {fallback.fields.map(field => <div className="record-property" key={field.id}>
        <span className="record-property-name">{field.name}</span>
        <EditableCell scope="local" field={field} value={row.cells[field.id]} update={value => updateDatabase(fallback.id, current => ({
          ...current, rows: current.rows.map(item => item.id === row.id ? { ...item, cells: { ...item.cells, [field.id]: value } } : item),
        }))}/>
      </div>)}
    </section>}
    {source.presentation.outline && !!headings.length && <nav className="shared-outline" aria-label="Оглавление">
      {headings.map(block => <button key={block.id} type="button" className="button ghost small"
        onClick={() => document.querySelector('.shared-page .bn-block[data-id="' + CSS.escape(blockId(block.id!)) + '"]')?.scrollIntoView()}>
        {typeof block.content === 'string' ? block.content : Array.isArray(block.content)
          ? block.content.map(part => typeof part === 'string' ? part : 'text' in part ? part.text : '').join('') : ''}
      </button>)}
    </nav>}
    <Editor key={page.id} page={editorPage} reveal={reveal?.pageId === page.id ? reveal : initialReveal} openPage={navigate} theme={theme} scope="local" readOnly publicView
      sharedChecks={{ values: { ...savedChecks, ...checked }, change: (id, value) => {
        const key = checkKeys.get(id)
        if (key) rememberPagePreference(viewScope, key, String(value))
        setChecked(current => ({ ...current, [id]: value }))
      } }}
      onChange={() => {}} onError={() => {}} getPage={id => pages.get(id)} renderDatabase={renderDatabase}
      renderPageLink={(id, style) => {
        const target = pages.get(id)
        if (!target) return null
        return <PageLinkCard page={target} style={style} href={'#' + encodeURIComponent(id)}/>
      }}/>
    {workspace.pages.filter(child => child.parentId === page.id && !placements.pages.has(child.id)).map(child =>
      <p key={child.id}><a href={'#' + encodeURIComponent(child.id)}>{titleOf(child)}</a></p>)}
    </article>
  </div>
}
