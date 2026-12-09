import type { BuildinArchive } from './buildinImport'
import type { NoteBlock } from './editorSchema'
import { dateInputValue, type Cell, type Database, type Field, type FieldKind, type Page, type TableView, type ViewLayout } from './model'

type Dict = Record<string, unknown>
type Bridge = EventTarget & { postMessage: (value: string) => void }
class BuildinReadError extends Error {
  constructor(message: string, readonly status: unknown) { super(message) }
}
const asObject = (value: unknown): Dict => value && typeof value === 'object' && !Array.isArray(value) ? value as Dict : {}
const entries = (value: unknown): Dict[] => Array.isArray(value) ? value.map(asObject) : []
const text = (value: unknown): string => typeof value === 'string' ? value : ''
const title = (value: unknown): string => text(value) || entries(value).map(part => text(part.plain_text) || text(asObject(part.text).content)).join('')
const sourceId = (value: unknown) => text(value).toLowerCase()
const validId = (id: string) => /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/.test(id)

function bridge() {
  const host = window as Window & { inlifePortableUpdates?: boolean; chrome?: { webview?: Bridge } }
  return host.inlifePortableUpdates === true ? host.chrome?.webview : undefined
}

export const hasDirectBuildin = () => Boolean(bridge())

export function watchBuildinCooldown(update: (until: number) => void) {
  const connection = bridge()
  const listen = (event: Event) => {
    const data = (event as MessageEvent).data
    if (data?.type === 'inlife:buildin-cooldown' && Number.isFinite(data.until)) update(data.until)
  }
  connection?.addEventListener('message', listen)
  return () => connection?.removeEventListener('message', listen)
}

async function call(action: string, args: Dict = {}): Promise<Dict> {
  const connection = bridge()
  if (!connection) throw new Error('Для прямого подключения откройте приложение InLife для Windows.')
  return new Promise((resolve, reject) => {
    const id = crypto.randomUUID()
    const done = () => { window.clearTimeout(timer); connection.removeEventListener('message', listen) }
    const listen = (event: Event) => {
      const result = asObject((event as MessageEvent).data)
      if (result.id !== id) return
      done()
      if (typeof result.error === 'string') reject(new BuildinReadError(result.error, result.status))
      else resolve(asObject(result.data))
    }
    const timer = window.setTimeout(() => { done(); reject(new Error('Buildin не ответил вовремя.')) }, action === 'connect' ? 230_000 : 750_000)
    connection.addEventListener('message', listen)
    try { connection.postMessage('inlife:buildin:' + JSON.stringify({ id, action, args })) }
    catch (error) { done(); reject(error) }
  })
}

async function remaining(action: string, args: Dict, initial?: Dict, received?: (count: number) => void, all: Dict[] = []): Promise<Dict[]> {
  const cursors = new Set<string>()
  let current = initial ?? await call(action, { ...args, page_size: 100 })
  while (true) {
    const batch = entries(current.results)
    all.push(...batch)
    received?.(all.length)
    if (current.has_more !== true) return all
    const cursor = text(current.next_cursor)
    if (!cursor || cursors.has(cursor)) throw new Error('Buildin вернул некорректный курсор. Импорт остановлен.')
    cursors.add(cursor)
    current = await call(action, { ...args, page_size: 100, start_cursor: cursor })
  }
}

export type BuildinSource = { id: string; name: string; roots: { id: string; name: string; database: boolean }[] }

export async function connectBuildin(): Promise<BuildinSource> {
  const space = await call('connect')
  const id = sourceId(space.id)
  if (space.restricted === true) return { id: 'buildin-selected-pages', name: 'Выбранные страницы Buildin', roots: [] }
  if (!validId(id)) throw new Error('Buildin не вернул идентификатор пространства.')
  let directory: Dict
  try { directory = await call('buildin_list_workspace_directory', { page_size: 100 }) }
  catch (error) {
    if (!(error instanceof BuildinReadError) || ![401, 403].includes(Number(error.status))) throw error
    return { id, name: title(space.name) || 'Выбранные страницы Buildin', roots: [] }
  }
  const sections = [
    ['team', 'buildin_list_team_pages'], ['shared', 'buildin_list_share_pages'], ['private', 'buildin_list_private_pages'],
  ]
  const roots = new Map<string, BuildinSource['roots'][number]>()
  const readable = new Map<string, Dict>()
  for (const [section, tool] of sections) {
    for (const item of await remaining(tool, {}, asObject(directory[section]))) {
      if (validId(sourceId(item.id))) readable.set(sourceId(item.id), item)
    }
  }
  for (const [key, item] of readable) {
    const parent = asObject(item.parent)
    if (parent.type !== 'workspace' && readable.has(sourceId(parent.page_id ?? parent.database_id))) continue
    roots.set(key, { id: key, name: title(item.title) || 'Без названия', database: item.page_type === 'database' })
  }
  return { id, name: title(space.name) || 'Buildin', roots: [...roots.values()] }
}

export async function buildinPageFromLink(raw: string): Promise<BuildinSource['roots'][number]> {
  const input = raw.trim()
  let path = input
  if (/^https:\/\//i.test(input)) {
    const link = new URL(input)
    if (link.hostname !== 'buildin.ai' && !link.hostname.endsWith('.buildin.ai')) throw new Error('Вставьте ссылку на страницу Buildin.')
    path = link.pathname
  }
  const matches = path.toLowerCase().match(/[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}|[\da-f]{32}/g)
  const value = matches?.at(-1)
  const id = value?.length === 32 ? value.replace(/^(........)(....)(....)(....)(............)$/, '$1-$2-$3-$4-$5') : value
  if (!id || !validId(id)) throw new Error('В ссылке не найден ID страницы Buildin.')
  try {
    const page = await call('buildin_get_page', { page_id: id })
    const columns = Object.values(asObject(page.properties)).map(asObject)
    return { id, name: title(page.title) || title(columns.find(column => column.type === 'title')?.title) || 'Страница Buildin', database: page.page_type === 'database' }
  } catch (error) {
    if (!(error instanceof BuildinReadError) || ![403, 404].includes(Number(error.status))) throw error
    const database = await call('buildin_get_database', { database_id: id })
    return { id, name: title(database.title) || 'База Buildin', database: true }
  }
}

async function stableId(id: string) {
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(id)))
  return 'buildin-' + Array.from(hash, byte => byte.toString(16).padStart(2, '0')).join('')
}

const fieldKinds: Record<string, FieldKind> = {
  rich_text: 'text', number: 'number', select: 'select', status: 'multi-select', multi_select: 'multi-select',
  date: 'date', people: 'person', checkbox: 'checkbox', url: 'url', email: 'email', phone_number: 'phone',
  relation: 'relation', created_time: 'date', last_edited_time: 'date', files: 'text', formula: 'text', rollup: 'text',
}
const layouts = new Set<ViewLayout>(['table', 'list', 'board', 'calendar', 'timeline', 'gallery', 'feed', 'chart', 'map', 'dashboard', 'form'])
const standardBlocks: Record<string, NoteBlock['type']> = {
  paragraph: 'paragraph', bulleted_list_item: 'bulletListItem', numbered_list_item: 'numberedListItem',
  to_do: 'checkListItem', toggle: 'toggleListItem', quote: 'quote', code: 'codeBlock', divider: 'divider',
  column_list: 'listvaColumns', column: 'listvaColumn',
}
const safeUrl = (value: unknown) => /^https:\/\//i.test(text(value)) ? text(value) : undefined

function viewOf(raw: Dict, index: number, dates: Field[]): TableView {
  const kind = text(raw.type) as ViewLayout
  const config = asObject(raw.config)
  const group = asObject(raw.group_by)
  const properties = entries(raw.property_layout)
  const sorts: TableView['sorts'] = entries(raw.sorts).flatMap((rule, i) => {
    const fieldId = text(rule.property) || text(asObject(rule.property).id)
    return fieldId && rule.disable !== true ? [{ id: 'buildin-sort-' + i, fieldId,
      direction: rule.direction === 'descending' ? 'desc' : 'asc' }] : []
  })
  return { id: text(raw.id) || 'view-' + index, name: title(raw.title) || kind || 'Таблица',
    layout: layouts.has(kind) ? kind : 'table',
    displayFieldId: text(config.date_property_id) || ((kind === 'calendar' || kind === 'timeline') ? dates[0]?.id : undefined),
    endFieldId: text(config.end_date_property_id) || undefined,
    calendarSpan: config.mode === 'week' ? 'week' : undefined,
    fieldOrder: properties.map(item => text(item.property_id)).filter(Boolean),
    hiddenFieldIds: properties.filter(item => item.visible === false).map(item => text(item.property_id)).filter(Boolean),
    columnWidths: Object.fromEntries(properties.flatMap(item => typeof item.width === 'number' && item.property_id ? [[text(item.property_id), item.width]] : [])),
    boardGroup: group.property_id ? { fieldId: text(group.property_id), hideEmpty: group.hide_empty_groups === true, order: group.sort === 'descending' ? 'desc' : 'asc' } : undefined,
    sorts,
  }
}

export type BuildinProgress = { label: string; done?: number; total?: number; discovering?: boolean }

export async function readBuildinSelection(source: BuildinSource, ids: Set<string>, progress: (status: BuildinProgress) => void): Promise<BuildinArchive> {
  const pages = new Map<string, Page>()
  const databases = new Map<string, Database>()
  const rawIds = new Map<string, Promise<string>>()
  const warnings = new Set<string>()
  const roots = source.roots.filter(item => ids.has(item.id))
  let total = roots.length
  let done = 0
  let omitted = 0
  const report = () => progress({ label: 'Читаем пространство «' + source.name + '»', done, total, discovering: true })
  const found = (count: number) => { if (count) { total += count; report() } }
  const finished = (count = 1) => { done += count; report() }
  report()

  async function readAvailable<T>(run: () => Promise<T>, context: string): Promise<T | undefined> {
    try { return await run() }
    catch (error) {
      if (!(error instanceof BuildinReadError) || ![403, 404].includes(Number(error.status))) throw error
      omitted++
      if (omitted <= 8) warnings.add(context + ' · ' + (error.status === 403 ? 'нет доступа.' : 'объект не найден.'))
      return undefined
    }
  }
  const mapId = (raw: string) => {
    const id = sourceId(raw)
    if (!rawIds.has(id)) rawIds.set(id, stableId(id))
    return rawIds.get(id)!
  }
  const cover = (raw: Dict) => safeUrl(asObject(asObject(raw.cover).external).url)
  const icon = (raw: Dict) => text(asObject(raw.icon).emoji) || 'file'

  async function blocks(parent: string, pageId: string): Promise<NoteBlock[]> {
    const result: NoteBlock[] = []
    const all = await readAvailable(() => remaining('buildin_get_block_children', { block_id: parent }),
      'Содержимое «' + (pageByInternalId.get(pageId)?.title || 'Без названия') + '»')
    if (!all) return result
    found(all.filter(raw => raw.in_trash !== true && validId(sourceId(raw.id)) &&
      (raw.type === 'child_database' || raw.type === 'child_page')).length)
    for (const raw of all) {
      const id = sourceId(raw.id)
      if (raw.in_trash === true || !validId(id)) continue
      const type = text(raw.type)
      const value = asObject(raw[type])
      if (type === 'child_database') {
        const databaseId = await database(id, pageId, title(value.title))
        if (databaseId) result.push({ type: 'listvaDatabase', props: { databaseId } })
        finished()
        continue
      }
      if (type === 'child_page') {
        await page(id, pageId, title(value.title))
        if (pages.has(id)) result.push({ type: 'listvaSubpage', props: { pageId: await mapId(id), appearance: 'row' } })
        finished()
        continue
      }
      if (type === 'table') {
        const rows = await readAvailable(() => remaining('buildin_get_block_children', { block_id: id }), 'Строки обычной таблицы')
        const cells = (rows ?? []).filter(row => row.type === 'table_row' && row.in_trash !== true)
          .map(row => {
            const value = asObject(row.table_row).cells
            return Array.isArray(value) ? value.map(cell => title(cell)) : []
          }).filter(row => row.length)
        const width = Math.max(Number(value.table_width) || 0, ...cells.map(row => row.length))
        if (cells.length && width > 0) result.push({ type: 'table', content: {
          type: 'tableContent', headerRows: value.has_column_header === true ? 1 : undefined,
          headerCols: value.has_row_header === true ? 1 : undefined,
          rows: cells.map(row => ({ cells: Array.from({ length: width }, (_, index) => row[index] ?? '') })),
        } })
        continue
      }
      const children = raw.has_children === true ? await blocks(id, pageId) : undefined
      const parts = entries(value.rich_text)
      const inline: NonNullable<NoteBlock['content']> = parts.flatMap<{
        type: 'text'; text: string; styles: Record<string, boolean>
      } | { type: 'link'; href: string; content: { type: 'text'; text: string; styles: Record<string, boolean> }[] }>(part => {
        const label = text(part.plain_text) || text(asObject(part.text).content)
        if (!label) return []
        const style = asObject(part.annotations)
        const styles = { bold: style.bold === true, italic: style.italic === true, underline: style.underline === true,
          strike: style.strikethrough === true, code: style.code === true }
        const item = { type: 'text' as const, text: label, styles }
        const url = safeUrl(part.href ?? asObject(asObject(part.text).link).url)
        return url ? [{ type: 'link' as const, href: url, content: [item] }] : [item]
      })
      const heading = /^heading_(\d)$/.exec(type)
      if (heading) {
        const level = Math.min(4, Math.max(1, Number(heading[1]))) as 1 | 2 | 3 | 4
        result.push({ type: 'heading', props: { level, isToggleable: value.is_toggleable === true }, content: inline, children })
      } else if (type === 'callout') {
        result.push({ type: 'listvaCallout', props: { icon: icon(value) }, children: [{ type: 'paragraph', content: inline }, ...(children ?? [])] })
      } else if (['image', 'file', 'video', 'audio', 'pdf'].includes(type)) {
        const url = safeUrl(asObject(value.external).url)
        const name = title(value.caption) || text(value.name) || 'Вложение Buildin'
        if (url) result.push({ type: type === 'pdf' ? 'file' : type as 'image' | 'file' | 'video' | 'audio', props: { url, name } })
        else {
          warnings.add('Встроенные файлы Buildin оставлены как ссылки на исходную страницу.')
          result.push({ type: 'paragraph', content: [{ type: 'link', href: 'https://buildin.ai/' + parent, content: [{ type: 'text', text: name, styles: {} }] }] })
        }
      } else if (standardBlocks[type]) {
        result.push({ type: standardBlocks[type], props: type === 'to_do' ? { checked: value.checked === true } : undefined,
          content: ['column_list', 'column', 'divider'].includes(type) ? undefined : inline, children } as NoteBlock)
      } else {
        warnings.add('Часть блоков перенесена в текстовом виде: ' + type + '.')
        result.push({ type: 'paragraph', content: inline.length ? inline : 'Блок Buildin: ' + type, children })
      }
    }
    return result
  }

  const pageByInternalId = new Map<string, Page>()
  async function page(id: string, parentId: string | null, fallback = '', record?: Dict) {
    if (pages.has(id)) return
    const raw = record ?? await readAvailable(() => call('buildin_get_page', { page_id: id }), 'Страница «' + fallback + '»')
    if (!raw || raw.in_trash === true) return
    const props = Object.values(asObject(raw.properties)).map(asObject)
    const name = title(raw.title) || title(props.find(item => item.type === 'title')?.title) || fallback || 'Без названия'
    const entry: Page = { id: await mapId(id), parentId, title: name, icon: icon(raw), cover: cover(raw), blocks: [], databaseIds: [] }
    pages.set(id, entry)
    pageByInternalId.set(entry.id, entry)
    if (!record || record.has_children !== false) entry.blocks = await blocks(id, entry.id)
  }

  async function database(id: string, parentId: string, fallback: string): Promise<string | undefined> {
    const internal = await mapId(id)
    if (databases.has(id)) return internal
    const raw = await readAvailable(() => call('buildin_get_database', { database_id: id }), 'База «' + fallback + '»')
    if (!raw) return
    const schema = Object.entries(asObject(raw.properties)).map(([name, value]) => ({ name, value: asObject(value) }))
    const fields: Field[] = []
    for (const { name, value } of schema) {
      const kind = text(value.type)
      if (kind === 'title') continue
      const config = asObject(value[kind])
      const options = entries(config.options).map(option => text(option.name)).filter(Boolean)
      fields.push({ id: text(value.id) || name, name, kind: fieldKinds[kind] ?? 'text', options: options.length ? options : undefined,
        targetDatabaseId: kind === 'relation' && validId(sourceId(config.database_id)) ? await mapId(sourceId(config.database_id)) : undefined })
      if (kind === 'formula' || kind === 'rollup' || kind === 'files') warnings.add('Формулы, сводки и файловые поля импортируются как доступные текстовые значения.')
    }
    const entry: Database = { id: internal, name: title(raw.title) || fallback || 'Таблица', fields, rows: [],
      titleFieldName: schema.find(item => item.value.type === 'title')?.name }
    databases.set(id, entry)
    let recordsFound = 0
    const [views = [], records] = await Promise.all([
      readAvailable(() => remaining('buildin_list_database_views', { database_id: id }), 'Виды базы «' + entry.name + '»'),
      (async () => {
        const collected: Dict[] = []
        await readAvailable(() => remaining('buildin_query_database', { database_id: id }, undefined, count => {
          found(count - recordsFound)
          recordsFound = count
        }, collected), 'Записи базы «' + entry.name + '»')
        return collected
      })(),
    ])
    entry.views = views.map((view, i) => viewOf(view, i, fields.filter(field => field.kind === 'date')))
    if (views.some(view => view.filter)) warnings.add('Условия фильтров Buildin в этом выпуске требуют ручной настройки.')
    for (let offset = 0; offset < records.length; offset += 4) {
      const batch = await Promise.allSettled(records.slice(offset, offset + 4).map(async record => {
      const recordId = sourceId(record.id)
      if (!validId(recordId) || record.in_trash === true) return
      await page(recordId, parentId, '', record)
      if (!pages.has(recordId)) return
      const cells: Record<string, Cell> = {}
      for (const field of fields) {
        const value = asObject(asObject(record.properties)[field.name])
        const type = text(value.type)
        const cell = value[type]
        if (field.kind === 'relation') {
          cells[field.id] = await Promise.all(entries(cell).map(v => sourceId(v.id)).filter(validId).map(mapId))
        } else if (field.kind === 'date') {
          const start = text(asObject(cell).start) || text(cell)
          const end = text(asObject(cell).end)
          if (dateInputValue(start)) cells[field.id] = dateInputValue(end) ? start + '|' + end : start
        } else if (field.kind === 'multi-select') {
          cells[field.id] = Array.isArray(cell) ? entries(cell).map(item => text(item.name)).filter(Boolean)
            : asObject(cell).name ? [text(asObject(cell).name)] : []
        } else if (field.kind === 'select') {
          cells[field.id] = text(asObject(cell).name)
        } else if (type === 'formula' || type === 'rollup') {
          const result = asObject(cell)
          cells[field.id] = title(result[text(result.type)]) || String(result[text(result.type)] ?? '')
        } else if (type === 'files' || type === 'people') {
          cells[field.id] = entries(cell).map(item => text(item.name)).filter(Boolean).join(', ')
        } else if (typeof cell === 'boolean' || typeof cell === 'number') cells[field.id] = cell
        else if (cell != null) cells[field.id] = title(cell)
      }
      return { id: recordId, pageId: await mapId(recordId), cells }
      }))
      for (const item of batch) {
        if (item.status === 'rejected') throw item.reason
        if (item.value) entry.rows.push(item.value)
      }
      finished(batch.length)
    }
    return internal
  }

  for (const root of roots) {
    if (root.database) {
      const hostId = await stableId('database-host:' + root.id)
      const databaseId = await database(root.id, hostId, root.name)
      if (databaseId) pages.set('host:' + root.id, { id: hostId, title: root.name, parentId: null, icon: 'table', databaseIds: [databaseId], blocks: [] })
    } else await page(root.id, null, root.name)
    finished()
  }
  if (!pages.size) throw new Error('В выбранном пространстве Buildin нет доступных страниц или баз. ' + [...warnings].slice(0, 2).join(' '))
  if (omitted) warnings.add('Пропущено недоступных частей: ' + omitted + '.')

  function linkPages(items: NoteBlock[]) {
    for (const block of items) {
      if (Array.isArray(block.content)) block.content = block.content.map(part => {
        if (typeof part !== 'object' || part.type !== 'link') return part
        const match = /^https:\/\/(?:[a-z0-9-]+\.)?buildin\.ai\/([a-f0-9-]{36})(?:[?#/]|$)/i.exec(part.href)
        const page = match && pages.get(sourceId(match[1]))
        return page ? { type: 'listvaPageLink', props: { pageId: page.id }, content: part.content } : part
      })
      if (block.children) linkPages(block.children)
    }
  }
  for (const value of pages.values()) linkPages(value.blocks)
  return { format: 'listva-buildin-1', space: { id: source.id, name: source.name },
    pages: [...pages.values()], databases: [...databases.values()], attachments: [], warnings: [...warnings] }
}
