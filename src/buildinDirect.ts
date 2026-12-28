import type { BuildinArchive } from './buildinImport'
import type { NoteBlock } from './editorSchema'
import { buildinBlock, buildinInline, buildinTable, buildinUrl, isBuildinDiscarded, unnamedBuildinReferences } from './buildinBlocks'
import { buildinId, SELECTED_BUILDIN_PAGES } from './buildinIds'
import { buildinDatabaseFields, buildinRecordCells, checkBuildinDatabaseLinks } from './buildinDatabase'
import { buildinDatabaseView } from './buildinDatabaseView'
import type { Database, Page } from './model'
import { rememberBuildinAnchor, type AnchorPart } from './buildinAnchorLinks'
import { pageParentCycles } from './pageHierarchy'
import { buildinAttachmentName, directFileLimit, directBuildinFileCount, materializeDirectBuildinFiles, rememberDirectBuildinFiles, type DirectFile } from './buildinAttachments'

type Dict = Record<string, unknown>
type Bridge = EventTarget & { postMessage: (value: string) => void }
class BuildinReadError extends Error {
  constructor(message: string, readonly status: unknown) { super(message) }
}
export function isBuildinTemporaryFailure(error: unknown) {
  return error instanceof BuildinReadError && [408, 429, 502, 503, 504].includes(Number(error.status))
}
const catalogListActions = new Set(['buildin_search', 'buildin_list_team_pages', 'buildin_list_share_pages', 'buildin_list_private_pages', 'inlife_buildin_list_roots'])
const asObject = (value: unknown): Dict => value && typeof value === 'object' && !Array.isArray(value) ? value as Dict : {}
const entries = (value: unknown): Dict[] => Array.isArray(value) ? value.map(asObject) : []
const text = (value: unknown): string => typeof value === 'string' ? value : ''
const title = (value: unknown): string => text(value) || entries(value).map(part =>
  (part.type === 'text' ? text(asObject(part.text).content) : '') || text(part.plain_text) || text(asObject(part.text).content)).join('')
const sourceId = (value: unknown) => buildinId(value) ?? text(value).toLowerCase()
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
      else {
        const data = asObject(result.data)
        const propertyContinuation = action === 'buildin_get_page_property' && typeof args.start_cursor === 'string'
        const requiresList = propertyContinuation || action === 'buildin_get_block_children' || action === 'buildin_query_database' || catalogListActions.has(action)
        if (requiresList && !Array.isArray(data.results) && !(propertyContinuation && (Array.isArray(data.relation) || Array.isArray(data.people) || Array.isArray(data.files)))) {
          reject(new BuildinReadError('Buildin вернул неполный список. Повторите чтение: данные не были импортированы.', 502))
        } else resolve(data)
      }
    }
    const timer = window.setTimeout(() => { done(); reject(new BuildinReadError('Buildin не ответил вовремя.', 408)) }, action === 'connect' ? 230_000 : 750_000)
    connection.addEventListener('message', listen)
    try { connection.postMessage('inlife:buildin:' + JSON.stringify({ id, action, args })) }
    catch (error) { done(); reject(error) }
  })
}

async function remaining(action: string, args: Dict, initial?: Dict, received?: (count: number) => void, all: Dict[] = [], read = call): Promise<Dict[]> {
  const cursors = new Set<string>()
  let current = initial ?? await read(action, { ...args, page_size: 100 })
  while (true) {
    const batch = entries(current.results)
    all.push(...batch)
    received?.(all.length)
    if (current.has_more !== true) return all
    const cursor = text(current.next_cursor)
    if (!cursor || cursors.has(cursor)) {
      const message = 'Buildin вернул некорректный курсор. Импорт остановлен.'
      if (catalogListActions.has(action))
        throw new BuildinReadError(message, 502)
      throw new Error(message)
    }
    cursors.add(cursor)
    current = await read(action, { ...args, page_size: 100, start_cursor: cursor })
  }
}

type BuildinNode = { id: string; name: string; database: boolean; parentId?: string; folder?: boolean; hasChildren?: boolean }
export type BuildinSource = { id: string; name: string; roots: BuildinNode[]; catalog?: BuildinNode[]; restricted?: boolean; catalogCycle?: boolean; searchIncomplete?: boolean }
const requestKey = (action: string, args: Dict) => JSON.stringify([action, args])
let linkedReads = new WeakMap<BuildinNode, { key: string; data: Dict; at: number }>()

function rawParentId(item: Dict, fallbackParent?: string) {
  const parent = asObject(item.parent)
  const id = sourceId(parent.page_id ?? parent.database_id ?? parent.folder_id ?? fallbackParent)
  return validId(id) ? id : undefined
}

function nodeOf(item: Dict, fallbackParent?: string): BuildinNode | undefined {
  const id = sourceId(item.id)
  if (!validId(id) || isBuildinDiscarded(item)) return
  const parentId = rawParentId(item, fallbackParent)
  const name = title(item.title) || title(Object.values(asObject(item.properties)).map(asObject).find(field => field.type === 'title')?.title)
  return { id, name: name || 'Без названия', database: item.object === 'database' || item.page_type === 'database',
    parentId: parentId !== id ? parentId : undefined,
    folder: item.page_type === 'folder', hasChildren: typeof item.has_children === 'boolean' ? item.has_children : undefined }
}

function mergeCatalogNode(node: BuildinNode, previous?: BuildinNode): BuildinNode {
  if (!previous) return node
  return { ...node, parentId: node.parentId ?? previous.parentId,
    name: node.name === 'Без названия' ? previous.name : node.name,
    database: node.database || previous.database,
    folder: node.folder || previous.folder,
    hasChildren: node.hasChildren === true || previous.hasChildren === true ? true : node.hasChildren ?? previous.hasChildren }
}

function unavailable(error: unknown) {
  return error instanceof BuildinReadError && [403, 404, 501].includes(Number(error.status))
}

export async function connectBuildin(): Promise<BuildinSource> {
  linkedReads = new WeakMap()
  const space = await call('connect')
  const spaceId = sourceId(space.id)
  let restricted = space.restricted === true || asObject(space.credential).resource_scope === 'pages'
  if (!restricted && !validId(spaceId)) throw new Error('Buildin не вернул идентификатор пространства.')
  const readable = new Map<string, BuildinNode>()
  const add = (items: Dict[]) => {
    for (const item of items) {
      const node = nodeOf(item)
      if (!node) continue
      readable.set(node.id, mergeCatalogNode(node, readable.get(node.id)))
    }
  }
  let searchIncomplete = false
  if (!restricted) {
    let directory: Dict | undefined
    try { directory = await call('buildin_list_workspace_directory', { page_size: 100 }) }
    catch (error) { if (!unavailable(error) && !isBuildinTemporaryFailure(error)) throw error }
    const sections = [
      ['team', 'buildin_list_team_pages'], ['shared', 'buildin_list_share_pages'], ['private', 'buildin_list_private_pages'],
    ]
    let listed = false
    for (const [section, tool] of sections) {
      const first = asObject(directory?.[section])
      const initial = Array.isArray(first.results) ? first : undefined
      const found: Dict[] = []
      try { await remaining(tool, {}, initial, undefined, found); listed = true }
      catch (error) {
        if (isBuildinTemporaryFailure(error)) searchIncomplete = true
        else if (!unavailable(error)) throw error
      }
      listed ||= !!initial || !!found.length
      add(found)
    }
    restricted = !listed
  }
  if (restricted) {
    const found: Dict[] = []
    try {
      await remaining('buildin_search', {}, undefined, undefined, found)
      searchIncomplete = false
    } catch (error) {
      if (isBuildinTemporaryFailure(error)) searchIncomplete = true
      else if (!unavailable(error)) throw error
    }
    add(found)
    if (!readable.size) {
      // The direct API retains the root listing even when MCP requires a parent ID.
      const granted: Dict[] = []
      try { await remaining('inlife_buildin_list_roots', {}, undefined, undefined, granted) }
      catch (error) {
        if (isBuildinTemporaryFailure(error)) searchIncomplete = true
        else if (!unavailable(error) && !(error instanceof BuildinReadError && [400, 401].includes(Number(error.status)))) throw error
      }
      add(granted)
    }
  }
  const checked = new Set<string>()
  let catalogCycle = false
  for (const node of readable.values()) {
    const path = new Set<string>()
    let next: BuildinNode | undefined = node
    while (next && !checked.has(next.id)) {
      if (path.has(next.id)) {
        readable.set(next.id, { ...next, parentId: undefined })
        catalogCycle = true
        break
      }
      path.add(next.id)
      next = next.parentId ? readable.get(next.parentId) : undefined
    }
    for (const id of path) checked.add(id)
  }
  const catalog = [...readable.values()]
  const roots = catalog.filter(node => !node.parentId || !readable.has(node.parentId))
  return { id: validId(spaceId) ? spaceId : SELECTED_BUILDIN_PAGES,
    name: title(space.name) || (restricted ? 'Выбранные страницы Buildin' : 'Buildin'),
    roots, catalog, restricted, catalogCycle, searchIncomplete }
}

export async function searchBuildinPages(query: string): Promise<BuildinSource['roots']> {
  const found = await remaining('buildin_search', { query: query.trim() })
  const nodes = found.map(item => nodeOf(item)).filter((node): node is BuildinNode => !!node)
  return [...new Map(nodes.map(node => [node.id, node])).values()]
}

export async function buildinPageFromLink(raw: string): Promise<BuildinSource['roots'][number]> {
  const input = raw.trim()
  let id = buildinId(input)
  if (!id) {
    let link: URL
    try { link = new URL(input) }
    catch { throw new Error('Вставьте HTTPS-ссылку на страницу Buildin или её идентификатор.') }
    if (link.protocol !== 'https:' || link.username || link.password || link.port ||
        (link.hostname !== 'buildin.ai' && !link.hostname.endsWith('.buildin.ai'))) {
      throw new Error('Вставьте HTTPS-ссылку на страницу Buildin.')
    }
    const matches = link.pathname.toLowerCase().match(/[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}|[\da-f]{32}/g)
    id = buildinId(matches?.at(-1))
  }
  if (!id) throw new Error('В ссылке не найден ID страницы Buildin.')
  try {
    const page = await call('buildin_get_page', { page_id: id })
    const node = nodeOf({ ...page, id })
    if (!node) throw new Error('Страница Buildin находится в архиве или корзине.')
    linkedReads.set(node, { key: requestKey('buildin_get_page', { page_id: id }), data: page, at: Date.now() })
    return node
  } catch (error) {
    if (!unavailable(error)) throw error
    try {
      const database = await call('buildin_get_database', { database_id: id })
      const node = nodeOf({ ...database, id, object: 'database' })
      if (!node) throw new Error('База Buildin находится в архиве или корзине.')
      linkedReads.set(node, { key: requestKey('buildin_get_database', { database_id: id }), data: database, at: Date.now() })
      return node
    } catch (reason) {
      if (!unavailable(reason)) throw reason
      throw new Error('В Buildin нет доступа к этой странице или базе. Проверьте, что при подключении вы выбрали именно её.')
    }
  }
}

async function stableId(id: string) {
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(id)))
  return 'buildin-' + Array.from(hash, byte => byte.toString(16).padStart(2, '0')).join('')
}

const safeUrl = (value: unknown) => buildinUrl(value)

export type BuildinProgress = { label: string; done?: number; total?: number; discovering?: boolean }

const interruptedReadTtlMs = 15 * 60_000
const interruptedReads = new WeakMap<BuildinSource, { selection: string; results: Map<string, Dict>; at: number }>()

export async function readBuildinSelection(source: BuildinSource, ids: Set<string>, progress: (status: BuildinProgress) => void, signal?: AbortSignal): Promise<BuildinArchive> {
  signal?.throwIfAborted()
  const selection = [...ids].sort().join(',')
  const previous = interruptedReads.get(source)
  const elapsed = previous ? Date.now() - previous.at : Infinity
  const results = previous?.selection === selection && elapsed >= 0 && elapsed < interruptedReadTtlMs
    ? previous.results : new Map<string, Dict>()
  // Reuse a direct-link lookup only on the immediate, first read in this connection.
  for (const root of source.roots) {
    if (!ids.has(root.id)) continue
    const linked = linkedReads.get(root)
    linkedReads.delete(root)
    const age = linked ? Date.now() - linked.at : Infinity
    if (linked && age >= 0 && age < 5_000 && !results.has(linked.key)) results.set(linked.key, linked.data)
  }
  const pending = new Map<string, Promise<Dict>>()
  const read = async (action: string, args: Dict = {}) => {
    signal?.throwIfAborted()
    const key = requestKey(action, args)
    const cached = results.get(key)
    if (cached) return Promise.resolve(cached)
    const active = pending.get(key)
    if (active) return active
    const request = call(action, args).then(response => {
      results.set(key, response)
      return response
    }).finally(() => pending.delete(key))
    pending.set(key, request)
    return request
  }
  interruptedReads.delete(source)
  try {
    const archive = await collectBuildinSelection(source, ids, progress, read)
    signal?.throwIfAborted()
    return archive
  } catch (error) {
    if (signal?.aborted) await Promise.allSettled(pending.values())
    if (signal?.aborted || isBuildinTemporaryFailure(error)) {
      interruptedReads.set(source, { selection, results, at: Date.now() })
    }
    throw error
  }
}

export { directBuildinFileCount }

export function saveDirectBuildinFiles(archive: BuildinArchive, scope: string,
  save: (file: File) => Promise<string>, progress: (done: number) => void) {
  return materializeDirectBuildinFiles(archive, scope, save, progress, async (id, key, propertyId) => {
    try { return await call('inlife_read_buildin_attachment', propertyId
      ? { page_id: id, property_id: propertyId, oss_name: key } : { block_id: id, oss_name: key }) }
    catch (error) {
      if (error instanceof BuildinReadError && Number(error.status) === 401) throw error
      return undefined
    }
  })
}

async function collectBuildinSelection(source: BuildinSource, ids: Set<string>, progress: (status: BuildinProgress) => void, read: typeof call): Promise<BuildinArchive> {
  const pages = new Map<string, Page>()
  const databases = new Map<string, Database>()
  const rawIds = new Map<string, Promise<string>>()
  const privateFiles: DirectFile[] = []
  const sourceBlocks = new WeakMap<NoteBlock, string>()
  const fileOccurrences = new Map<string, number>()
  const inlineOwners = new Map<string, string>()
  const standaloneDatabases = new Set<string>()
  const databaseHosts = new Map<string, string>()
  const databaseSourceParents = new Map<string, string>()
  const confirmedParents = new Map<string, string>()
  const metadataParents = new Map<string, string>()
  const unreadable = new Set<string>()
  const catalog = new Map<string, BuildinNode>()
  const sidebar = new Map<string, Map<string, BuildinNode>>()
  function remember(node: BuildinNode) {
    const previous = catalog.get(node.id)
    const known = mergeCatalogNode(node, previous)
    if (previous?.parentId && previous.parentId !== known.parentId) sidebar.get(previous.parentId)?.delete(node.id)
    catalog.set(node.id, known)
    if (known.parentId) {
      if (!sidebar.has(known.parentId)) sidebar.set(known.parentId, new Map())
      sidebar.get(known.parentId)!.set(known.id, known)
    }
    return known
  }
  for (const node of [...(source.catalog ?? []), ...source.roots]) remember(node)
  const warnings = new Set<string>()
  if (source.catalogCycle) warnings.add('В каталоге Buildin найдена циклическая вложенность. Начало такой ветки перенесено на верхний уровень.')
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
      if (!(error instanceof BuildinReadError) || !unavailable(error)) throw error
      const status = Number(error.status)
      omitted++
      if (omitted <= 8) warnings.add(context + ' · ' + (status === 403 ? 'нет доступа.' : status === 404 ? 'объект не найден.' : 'Buildin не предоставил этот способ чтения.'))
      return undefined
    }
  }
  const mapId = (raw: string) => {
    const id = sourceId(raw)
    if (!rawIds.has(id)) rawIds.set(id, stableId(id))
    return rawIds.get(id)!
  }
  const cover = (raw: Dict) => safeUrl(asObject(asObject(raw.cover).external).url)
  const icon = (raw: Dict) => {
    const value = asObject(raw.icon)
    const address = safeUrl(asObject(value.external).url)
    return text(value.emoji) || (address ? 'image:' + address : undefined)
  }
  const timestamp = (value: unknown) => {
    const input = text(value)
    return /^\d{4}-\d{2}-\d{2}T/.test(input) && Number.isFinite(Date.parse(input)) ? input : undefined
  }

  function isPageFolder(raw: Dict, id: string) {
    if (raw.type !== 'folder') return false
    const value = asObject(raw.folder)
    const target = sourceId(value.folder_id ?? value.page_id)
    return validId(target) || catalog.get(id)?.folder === true
  }

  async function blocks(parent: string, pageId: string, ratios?: number[], ancestors = new Set<string>(), embedded?: Dict[]): Promise<NoteBlock[]> {
    if (ancestors.has(parent) || ancestors.size >= 100) {
      warnings.add('Не удалось перенести слишком глубокое или циклическое дерево блоков.')
      return []
    }
    const visited = new Set([...ancestors, parent])
    const result: NoteBlock[] = []
    const append = (block: NoteBlock, id: string) => { sourceBlocks.set(block, id); result.push(block) }
    const linkedPages = new Set<string>()
    const linkedDatabases = new Set<string>()
    const all: Dict[] = embedded ?? []
    const bodyRead = embedded ?? await readAvailable(() => remaining('buildin_get_block_children', { block_id: parent }, undefined, undefined, all, read),
      'Содержимое «' + (pageByInternalId.get(pageId)?.title || 'Без названия') + '»')
    found(new Set(all.filter(raw => !isBuildinDiscarded(raw) && validId(sourceId(raw.id)) &&
      (raw.type === 'child_database' || raw.type === 'child_page' || raw.type === 'child_mind_map' ||
        isPageFolder(raw, sourceId(raw.id)))).map(raw => sourceId(raw.id))).size)
    const seenBlocks = new Set<string>()
    for (const raw of all) {
      const id = sourceId(raw.id)
      if (isBuildinDiscarded(raw) || !validId(id) || seenBlocks.has(id)) continue
      seenBlocks.add(id)
      const type = text(raw.type)
      const value = asObject(raw[type])
      if (type === 'column') {
        const weight = Number(value.width_ratio)
        ratios?.push(Number.isFinite(weight) && weight > 0 ? weight : 1)
      }
      if (type === 'child_database') {
        const target = sourceId(value.database_id)
        const databaseSource = validId(target) ? target : id
        const name = title(value.title)
        const databaseId = await database(databaseSource, pageId, name, typeof value.is_inline === 'boolean' ? value.is_inline : undefined)
        if (databaseId && standaloneDatabases.has(databaseSource)) {
          await databasePage({ id: databaseSource, name, database: true }, pageId)
          const hostId = databaseHosts.get(databaseSource)
          if (hostId && hostId !== pageId && !linkedPages.has(hostId)) {
            linkedPages.add(hostId)
            if (!confirmedParents.has(hostId)) confirmedParents.set(hostId, pageId)
            append({ type: 'listvaSubpage', props: { pageId: hostId, appearance: 'row' } }, id)
          }
        } else if (databaseId) {
          if (!inlineOwners.has(databaseSource)) inlineOwners.set(databaseSource, pageId)
          if (!linkedDatabases.has(databaseId)) {
            linkedDatabases.add(databaseId)
            append({ type: 'listvaDatabase', props: { databaseId } }, id)
          }
        }
        finished()
        continue
      }
      if (type === 'child_page' || isPageFolder(raw, id)) {
        const reference = sourceId(value.page_id ?? value.folder_id)
        const target = validId(reference) ? reference : id
        await page(target, pageId, title(value.title))
        const child = pages.get(target)
        if (child && child.id !== pageId && !linkedPages.has(child.id)) {
          linkedPages.add(child.id)
          if (!confirmedParents.has(child.id)) confirmedParents.set(child.id, pageId)
          append({ type: 'listvaSubpage', props: { pageId: child.id, appearance: 'row' } }, id)
        }
        finished()
        if (type === 'child_page' || child) continue
      }
      if (type === 'table_row') {
        const table = buildinTable({}, [raw])
        if (table) append(table, id)
        continue
      }
      if (type === 'table') {
        const rows = entries(value.children)
        const available = rows.length > 0 || await readAvailable(() => remaining('buildin_get_block_children', { block_id: id }, undefined, undefined, rows, read), 'Строки обычной таблицы')
        const table = buildinTable(value, rows)
        if (table) append(table, id)
        else if (available) {
          const empty = buildinTable(value, [{ type: 'table_row', table_row: { cells: [[]] } }])
          if (empty) append(empty, id)
        } else {
          const sourcePage = sourcePageIds.get(pageId) ?? parent
          const url = 'https://buildin.ai/docs/' + sourcePage
          result.push(buildinBlock('link_to_page', { url, title: 'Открыть таблицу в Buildin' }, undefined, () => {}, url))
        }
        continue
      }
      const widths: number[] = []
      const syncSource = type === 'synced_block' ? sourceId(asObject(value.synced_from).block_id) : ''
      const inlineChildren = Array.isArray(value.children) ? entries(value.children) : undefined
      let children = inlineChildren?.length || raw.has_children === true
        ? await blocks(id, pageId, type === 'column_list' ? widths : undefined, visited, inlineChildren?.length ? inlineChildren : undefined)
        : undefined
      if (!children?.length && validId(syncSource) && syncSource !== id) children = await blocks(syncSource, pageId, undefined, visited)
      const owner = pageByInternalId.get(pageId)
      const sourcePage = owner && sourcePageIds.get(owner.id)
      const mindId = sourceId(value.mind_map_id ?? value.page_id ?? id)
      const rootNode = asObject(value.root)
      const hasMindTree = Array.isArray(value.nodes) || Array.isArray(rootNode.children) || Array.isArray(rootNode.rich_text)
      const mind = (type === 'mind_map' || type === 'child_mind_map') && validId(mindId) && !hasMindTree && !children?.length
        ? await readMindMap(mindId) : undefined
      const fileKey = text(asObject(value.file).oss_name)
      const fileSize = asObject(value.file).size ?? value.size
      const isPrivateFile = ['image', 'file', 'video', 'audio', 'pdf'].includes(type) && value.type === 'file' &&
        fileKey.startsWith('s3/') && fileKey.length <= 1024 && !fileKey.includes('://')
      const captureFile = isPrivateFile && !(typeof fileSize === 'number' && fileSize > directFileLimit)
      const converted = buildinBlock(type, { ...value, ...mind, id: mindId }, children, warning => {
        if (!captureFile) warnings.add(warning)
      },
        'https://buildin.ai/docs/' + (sourcePage ?? parent), widths, type === 'synced_block' ? (validId(syncSource) ? syncSource : id) : undefined, type === 'mind_map' ? ancestors.size : 0)
      if (isPrivateFile && !captureFile) warnings.add('Вложения Buildin больше 8 МБ оставлены ссылками на источник.')
      if (captureFile && converted.type === 'paragraph') {
        const identity = pageId + ':' + id
        const occurrence = (fileOccurrences.get(identity) ?? 0) + 1
        fileOccurrences.set(identity, occurrence)
        converted.id = 'buildin-file-' + id + '-' + occurrence
        const caption = buildinInline(value.caption).map(part => part.type === 'text' ? part.text : part.content[0].text).join('')
        privateFiles.push({ block: converted, pageId, blockId: id, key: fileKey, type: type === 'pdf' ? 'file' : type as Extract<DirectFile, { block: NoteBlock }>['type'],
          name: text(value.name) || text(asObject(value.file).name) || buildinAttachmentName(fileKey) || 'Вложение Buildin', caption })
      }
      if (type === 'child_mind_map') {
        finished()
        if (mind && isBuildinDiscarded(mind)) continue
        if (validId(mindId) && !pages.has(mindId) && converted.type === 'listvaMindMap') {
          const internal = await mapId(mindId)
          if (!pages.has(mindId)) registerPage(mindId, { id: internal, parentId: pageId,
            title: title(mind?.title) || title(value.title) || 'Интеллект-карта', icon: 'file',
            blocks: [converted], databaseIds: [], createdAt: timestamp(mind?.created_time), editedAt: timestamp(mind?.last_edited_time) })
        }
        const target = pages.get(mindId)
        if (target && target.id !== pageId) {
          if (!confirmedParents.has(target.id)) confirmedParents.set(target.id, pageId)
          if (!linkedPages.has(target.id)) {
            linkedPages.add(target.id)
            append({ type: 'listvaSubpage', props: { pageId: target.id, appearance: 'row' } }, id)
          }
          continue
        }
      }
      append(converted, id)
    }
    if (!bodyRead && !ancestors.size && sourcePageIds.get(pageId) === parent) {
      const owner = pageByInternalId.get(pageId)
      if (owner) owner.buildinPartialPrefix = result.length
    }
    return result
  }


  function readMindMap(id: string) {
    return readAvailable(() => read('buildin_get_mind_map', { mind_map_id: id }), 'Интеллект-карта Buildin')
  }

  const pageByInternalId = new Map<string, Page>()
  const sourcePageIds = new Map<string, string>()
  function registerPage(id: string, entry: Page) {
    pages.set(id, entry)
    pageByInternalId.set(entry.id, entry)
    sourcePageIds.set(entry.id, id)
  }

  async function page(id: string, parentId: string | null, fallback = '', record?: Dict) {
    if (pages.has(id)) return
    const raw = record ?? await readAvailable(() => read('buildin_get_page', { page_id: id }), 'Страница «' + fallback + '»')
    if (!raw) { unreadable.add(id); return }
    if (isBuildinDiscarded(raw)) return
    const props = Object.values(asObject(raw.properties)).map(asObject)
    const recordTitle = title(props.find(item => item.type === 'title')?.title)
    const name = (record ? recordTitle || title(raw.title) : title(raw.title) || recordTitle) || fallback || 'Без названия'
    const isFolder = raw.page_type === 'folder' || catalog.get(id)?.folder
    const entry: Page = { id: await mapId(id), parentId, title: name, icon: icon(raw) ?? (isFolder ? 'folder' : 'file'),
      cover: cover(raw), createdAt: timestamp(raw.created_time), editedAt: timestamp(raw.last_edited_time),
      createdBy: text(asObject(raw.created_by).name) || undefined, editedBy: text(asObject(raw.last_edited_by).name) || undefined,
      blocks: [], databaseIds: [] }
    registerPage(id, entry)
    const sourceParent = !record && (rawParentId(raw) ?? catalog.get(id)?.parentId)
    if (sourceParent && sourceParent !== id) metadataParents.set(entry.id, sourceParent)
    const hasChildren = catalog.get(id)?.hasChildren
    if (!record && (isFolder || hasChildren === true || source.restricted && ids.has(id) && hasChildren === undefined)) await readSidebarChildren(id)
    if (raw.page_type === 'mind_map') {
      const mind = await readMindMap(id)
      entry.blocks = [buildinBlock('mind_map', { id, title: name, ...mind }, undefined,
        warning => warnings.add(warning), 'https://buildin.ai/docs/' + id)]
    } else if (!record || record.has_children !== false) entry.blocks = await blocks(id, entry.id)
    if (!record) await importSidebarChildren(id, entry.id)
  }

  async function readSidebarChildren(id: string) {
    const found: Dict[] = []
    try { await remaining('buildin_list_pages', { parent_id: id }, undefined, undefined, found, read) }
    catch (error) {
      if (!unavailable(error)) throw error
      warnings.add('Buildin не открыл список вложенных страниц для части веток. Переносится доступное содержимое.')
    }
    for (const item of found) {
      const node = nodeOf(item, id)
      if (node) remember(node)
    }
  }

  async function importSidebarChildren(id: string, parentId: string | null, skipped = new Set<string>()) {
    if (skipped.has(id)) return
    const lineage = new Set([...skipped, id])
    for (const child of sidebar.get(id)?.values() ?? []) {
      if (child.database) await databasePage(child, parentId)
      else await page(child.id, parentId, child.name)
      const imported = pages.get(child.id) ?? pages.get('host:' + child.id)
      if (imported && parentId && parentId !== imported.id && !confirmedParents.has(imported.id)) confirmedParents.set(imported.id, parentId)
      if (!imported && unreadable.has(child.id)) await importSidebarChildren(child.id, parentId, lineage)
    }
  }

  const inlineDatabases = new Set<string>()
  async function database(id: string, parentId: string, fallback: string, childInline?: boolean): Promise<string | undefined> {
    const internal = await mapId(id)
    if (databases.has(id)) {
      if (!inlineDatabases.has(id) && !standaloneDatabases.has(id)) {
        if (childInline === true) inlineDatabases.add(id)
        if (childInline === false) standaloneDatabases.add(id)
      }
      return internal
    }
    const raw = await readAvailable(() => read('buildin_get_database', { database_id: id }), 'База «' + fallback + '»')
    if (!raw) { unreadable.add(id); return }
    if (isBuildinDiscarded(raw)) return
    const sourceParent = rawParentId(raw) ?? catalog.get(id)?.parentId
    if (sourceParent && sourceParent !== id) databaseSourceParents.set(id, sourceParent)
    const isInline = typeof raw.is_inline === 'boolean' ? raw.is_inline : childInline
    if (isInline === true) inlineDatabases.add(id)
    if (isInline === false) standaloneDatabases.add(id)
    const recordParent = isInline === false ? await stableId('database-host:' + id) : parentId
    const { fields, optionNames, titleFieldName, titleFieldId } = await buildinDatabaseFields(raw.properties, mapId, warning => warnings.add(warning))
    const entry: Database = { id: internal, name: title(raw.title) || fallback || 'Таблица', fields, rows: [],
      titleFieldName, sourceTitleFieldId: titleFieldId }
    databases.set(id, entry)
    let recordsFound = 0
    const views: Dict[] = []
    try { await remaining('buildin_list_database_views', { database_id: id }, undefined, undefined, views, read) }
    catch (error) {
      if (!unavailable(error) && !isBuildinTemporaryFailure(error)) throw error
      warnings.add('Buildin не предоставил все виды базы «' + entry.name + '». Записи можно перенести без этих настроек.')
    }
    const records: Dict[] = []
    await readAvailable(() => remaining('buildin_query_database', { database_id: id }, undefined, count => {
      found(count - recordsFound)
      recordsFound = count
    }, records, read), 'Записи базы «' + entry.name + '»')
    const viewIds = new Set<string>()
    entry.views = views.flatMap((view, i) => {
      const converted = buildinDatabaseView(view, i, fields, raw.properties, titleFieldId, warning => warnings.add(warning))
      if (viewIds.has(converted.id)) return []
      viewIds.add(converted.id)
      return [converted]
    })
    const seenRows = new Set<string>()
    const uniqueRecords = records.filter(record => {
      const recordId = sourceId(record.id)
      if (!validId(recordId) || isBuildinDiscarded(record) || seenRows.has(recordId)) return false
      const owner = buildinId(asObject(record.parent).database_id)
      if (owner && owner !== id) {
        warnings.add('Запись, в которой Buildin указал другую базу, не добавлена в текущую базу.')
        return false
      }
      seenRows.add(recordId)
      return true
    })
    const primaryView = views[0]
    const viewId = sourceId(primaryView?.id)
    if (uniqueRecords.length > 1 && validId(viewId)) {
      let manual = primaryView.page_sort
      if (!Array.isArray(manual)) {
        try {
          const detail = await read('buildin_get_database_view', { database_id: id, view_id: viewId })
          manual = detail.page_sort
        } catch (error) {
          if (!unavailable(error) && !isBuildinTemporaryFailure(error)) throw error
          warnings.add('Buildin не передал ручной порядок основного вида. Записи сохранены в исходном порядке выдачи.')
        }
      }
      if (Array.isArray(manual) && manual.length) {
        const ids = [...new Set(manual.map(sourceId).filter(validId))]
        const rank = new Map(ids.map((id, position) => [id, position]))
        const position = (record: Dict) => rank.get(sourceId(record.id)) ?? ids.length
        uniqueRecords.sort((a, b) => position(a) - position(b))
      }
    }
    total -= records.length - uniqueRecords.length
    for (let offset = 0; offset < uniqueRecords.length; offset += 4) {
      const batch = await Promise.allSettled(uniqueRecords.slice(offset, offset + 4).map(async record => {
      const recordId = sourceId(record.id)
      if (!validId(recordId) || isBuildinDiscarded(record)) return
      await page(recordId, recordParent, '', record)
      const importedRecord = pages.get(recordId)
      if (!importedRecord) return
      if (recordParent !== importedRecord.id) importedRecord.parentId = recordParent
      const cells = await buildinRecordCells(fields, record.properties, mapId, warning => warnings.add(warning), async (propertyId, kind) => {
        const args = { page_id: recordId, property_id: propertyId }
        const refs: Dict[] = []
        const readProperty: typeof read = async (action, params) => {
          const raw = await read(action, params)
          const results = Array.isArray(raw.results) ? raw.results : raw[kind]
          return Array.isArray(results) ? { ...raw, results: results.map(item => typeof item === 'string' ? { id: item } : item) } : raw
        }
        try {
          const first = await readProperty('buildin_get_page_property', { ...args, page_size: 100 })
          if (!Array.isArray(first.results)) return undefined
          if (first.has_more === true && !text(first.next_cursor)) return { partial: first.results }
          return await remaining('buildin_get_page_property', args, first, undefined, refs, readProperty)
        } catch (error) {
          if (unavailable(error)) return refs.length ? { partial: refs } : undefined
          throw error
        }
      }, 'https://buildin.ai/docs/' + recordId, optionNames, asset => {
        if (!asset.key.startsWith('s3/') || asset.key.length > 1024 || asset.key.includes('://') ||
            typeof asset.size === 'number' && asset.size > directFileLimit) return false
        privateFiles.push({ ...asset, databaseId: internal, pageId: importedRecord.id, sourcePageId: recordId })
        return true
      })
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

  async function databasePage(node: BuildinNode, parentId: string | null) {
    if (databaseHosts.has(node.id) || inlineDatabases.has(node.id) && inlineOwners.has(node.id)) return
    const hostId = await stableId('database-host:' + node.id)
    const databaseId = await database(node.id, hostId, node.name)
    if (!databaseId || inlineDatabases.has(node.id) && inlineOwners.has(node.id)) return
    databaseHosts.set(node.id, hostId)
    const sourceParent = databaseSourceParents.get(node.id)
    if (sourceParent) metadataParents.set(hostId, sourceParent)
    const entry: Page = { id: hostId, title: databases.get(node.id)?.name ?? node.name,
      parentId, icon: 'table', databaseIds: [databaseId], blocks: [] }
    pages.set('host:' + node.id, entry)
    pageByInternalId.set(hostId, entry)
  }

  for (const root of roots) {
    if (root.database) await databasePage(root, null)
    else await page(root.id, null, root.name)
    if (unreadable.has(root.id)) await importSidebarChildren(root.id, null)
    finished()
  }
  const replacedHosts = new Map<string, string>()
  for (const id of inlineDatabases) {
    const owner = inlineOwners.get(id)
    const host = databaseHosts.get(id)
    if (!owner || !host || owner === host) continue
    // A selected inline database is already visible in its imported parent.
    pages.delete('host:' + id)
    replacedHosts.set(host, owner)
  }
  const positions = new Map<string, number>()
  const parents = new Map<string, Page>()
  const inferred = new Map<string, number>()
  for (const value of pages.values()) {
    positions.set(value.id, positions.size)
    parents.set(value.id, value)
  }
  function visibleParent(id: string | null | undefined, child: string) {
    const target = id && (replacedHosts.get(id) ?? id)
    return target && target !== child && parents.has(target) ? target : null
  }
  for (const value of pages.values()) {
    value.parentId = visibleParent(value.parentId, value.id)
    if (value.parentId !== null) continue
    const sourceParent = metadataParents.get(value.id)
    const resolved = sourceParent ? pages.get(sourceParent)?.id ?? databaseHosts.get(sourceParent) : undefined
    const direct = visibleParent(confirmedParents.get(value.id), value.id)
    value.parentId = direct ?? visibleParent(resolved, value.id)
    if (value.parentId) inferred.set(value.id, direct ? 1 : 0)
  }
  for (const cycle of pageParentCycles(parents.values())) {
    // Drop a weaker metadata edge before discarding a directly observed parent.
    const parentRank = (id: string) => inferred.get(id) ?? 2
    const last = cycle.reduce((a, b) => parentRank(b) < parentRank(a) ||
      parentRank(b) === parentRank(a) && positions.get(b)! > positions.get(a)! ? b : a)
    parents.get(last)!.parentId = null
    warnings.add('В Buildin найдена циклическая вложенность. Начало такой ветки оставлено на верхнем уровне.')
  }
  if (!pages.size) throw new Error('В выбранном пространстве Buildin нет доступных страниц или баз. ' + [...warnings].slice(0, 2).join(' '))
  if (omitted) warnings.add('Пропущено недоступных частей: ' + omitted + '.')

  const anchors = new Map<string, Map<string, NoteBlock | null>>()
  for (const owner of pages.values()) {
    const targets = new Map<string, NoteBlock | null>()
    const visit = (items: NoteBlock[]) => {
      for (const block of items) {
        const source = sourceBlocks.get(block)
        if (source) targets.set(source, targets.has(source) ? null : block)
        if (block.children && block.type !== 'listvaSynced') visit(block.children)
      }
    }
    visit(owner.blocks)
    anchors.set(owner.id, targets)
  }
  async function linkInline(content: Extract<NoteBlock['content'], unknown[]>, ownerId: string) {
    return Promise.all(content.map(async part => {
      if (typeof part !== 'object' || !part || (part.type !== 'link' && part.type !== 'listvaPageLink')) return part
      const reference = part.type === 'listvaPageLink'
      const match = part.type === 'link' && /^https:\/\/(?:[a-z0-9-]+\.)?buildin\.ai\/[^?#]*?([a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}|[a-f0-9]{32})(?:[?#/]|$)/i.exec(part.href)
      const address = match && part.type === 'link' ? new URL(part.href) : undefined
      const id = reference ? buildinId(part.props?.pageId) : match && buildinId(match[1])
      const databaseParent = id && inlineOwners.get(id)
      const page = id && (pages.get(id) ?? pages.get('host:' + id) ?? (databaseParent ? pageByInternalId.get(databaseParent) : undefined))
      const legacy = page && (reference || page.id !== ownerId)
        ? { type: 'listvaPageLink' as const, props: { pageId: page.id, keepInline: reference, blockId: '' }, content: part.content }
        : reference ? { ...part, props: { pageId: id ? await mapId(id) : '', keepInline: true, blockId: '' } } : part
      const hash = match && address?.hash.slice(1)
      const query = match && address?.searchParams.get('block')
      const block = reference ? buildinId(part.props?.blockId) : buildinId(hash) ?? buildinId(query)
      if (!block) {
        if (reference && page && unnamedBuildinReferences.has(part) && Array.isArray(part.content)) {
          const renamed = { ...legacy, content: part.content.map(item => ({ ...item, text: page.title })) }
          rememberBuildinAnchor(renamed, renamed, legacy)
          return renamed
        }
        if (part.type === 'link' && (hash || query)) { rememberBuildinAnchor(part, part, legacy); return part }
        return legacy
      }
      const fallback: AnchorPart = part.type === 'link' ? part : { type: 'link', href: 'https://buildin.ai/' + id + '#' + block, content: part.content ?? [] }
      const target = page && anchors.get(page.id)?.get(block)
      if (!target || !page || (hash && !buildinId(hash)) || (query && buildinId(query) !== block)) {
        rememberBuildinAnchor(fallback, fallback, legacy)
        return fallback
      }
      target.id ||= 'buildin-block-' + block
      const link = { type: 'listvaPageLink' as const, props: { pageId: page.id, keepInline: true, blockId: target.id }, content: part.content }
      rememberBuildinAnchor(link, fallback, legacy)
      return link
    }))
  }
  async function linkPages(items: NoteBlock[], ownerId: string) {
    for (const block of items) {
      if (Array.isArray(block.content)) block.content = await linkInline(block.content, ownerId)
      else if (block.content && typeof block.content === 'object' && block.content.type === 'tableContent') {
        for (const row of block.content.rows) for (const cell of row.cells) {
          if (typeof cell === 'object' && !Array.isArray(cell) && 'content' in cell && Array.isArray(cell.content))
            cell.content = await linkInline(cell.content, ownerId)
        }
      }
      if (block.children) await linkPages(block.children, ownerId)
    }
  }
  for (const value of pages.values()) await linkPages(value.blocks, value.id)
  checkBuildinDatabaseLinks([...databases.values()], warning => warnings.add(warning))
  const archive: BuildinArchive = { format: 'listva-buildin-1', space: { id: source.id, name: source.name },
    pages: [...pages.values()], databases: [...databases.values()], attachments: [], warnings: [...warnings] }
  rememberDirectBuildinFiles(archive, privateFiles)
  return archive
}
