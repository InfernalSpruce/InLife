import { prepareWorkspaceBlocks } from './workspaceBlocks'
import { hasPageParentCycle, hasRecordParentCycle } from './pageHierarchy'
import { editorSchema } from './editorSchema'
import { validStoredBlocks, validStoredRecordTemplates } from './storedBlocks'
import { Unzip, UnzipInflate } from 'fflate'
import { normalizeBuildinTitle } from './buildinTitles'
import { buildinPropertyKey } from './buildinIds'
import { sameJson } from './workspacePatch'
import { dateInputValue, normalizeWorkspaceDates, partialBuildinRelationKey, type Cell, type Database, type Page, type Workspace } from './model'
import { cloud, IMPORT_CHUNK_BYTES, isLocalScope, writeLocal } from './storage'

type Attachment = { id: string; name: string; mime: string; size: number }
export type BuildinArchive = {
  format: 'listva-buildin-1'
  space?: { id: string; name: string }
  pages: Page[]
  databases: Database[]
  attachments: Attachment[]
  warnings?: string[]
}
const idPattern = /^buildin-[a-f0-9]{64}$/
const filePattern = /^[a-f0-9]{64}$/

function normalizeBuildinDatabase(database: Database): Database {
  const dateFields = database.fields.filter(field => field.kind === 'date')
  if (!dateFields.length) return database
  const rows = database.rows.map(row => {
    let cells = row.cells
    for (const field of dateFields) {
      const raw: unknown = cells[field.id]
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue
      const value = 'date' in raw ? raw.date : raw
      const start = value && typeof value === 'object' && 'start' in value && typeof value.start === 'string' ? value.start : ''
      const end = value && typeof value === 'object' && 'end' in value && typeof value.end === 'string' ? value.end : ''
      cells = { ...cells }
      if (dateInputValue(start)) cells[field.id] = dateInputValue(end) ? start + '|' + end : start
      else delete cells[field.id]
    }
    return cells === row.cells ? row : { ...row, cells }
  })
  return rows.some((row, i) => row !== database.rows[i]) ? { ...database, rows } : database
}

async function readZip(file: File, select: (name: string) => number | undefined,
  use: (name: string, bytes: Uint8Array<ArrayBuffer>) => void | Promise<void>, stop = () => false) {
  const reader = file.stream().getReader()
  const ready: { name: string; bytes: Uint8Array<ArrayBuffer> }[] = []
  const unzip = new Unzip(entry => {
    const limit = select(entry.name)
    const size = entry.originalSize
    if (limit === undefined) {
      if (size === undefined || size > 96 * 1024 * 1024) throw new Error('В архиве есть неподдерживаемая запись.')
      return
    } else {
      if (size === undefined || size > limit) throw new Error('Размер записи в архиве превышает ожидаемый.')
      const bytes = new Uint8Array(size)
      let offset = 0
      entry.ondata = (error, data, final) => {
        if (error) throw error
        if (offset + data.length > bytes.length) throw new Error('В архиве изменился размер записи.')
        bytes.set(data, offset)
        offset += data.length
        if (final) {
          if (offset !== size) throw new Error('Запись в архиве повреждена.')
          ready.push({ name: entry.name, bytes })
        }
      }
    }
    entry.start()
  })
  unzip.register(UnzipInflate)
  try {
    while (!stop()) {
      const next = await reader.read()
      unzip.push(next.value ?? new Uint8Array(), next.done)
      for (const entry of ready) await use(entry.name, entry.bytes)
      ready.length = 0
      if (next.done) break
    }
  } finally {
    await reader.cancel()
    reader.releaseLock()
  }
}

export async function readBuildinArchive(file: File) {
  let manifest: Uint8Array | undefined
  await readZip(file, name => name === 'manifest.json' ? 32 * 1024 * 1024 : undefined,
    (_name, bytes) => { manifest = bytes }, () => !!manifest)
  if (!manifest) throw new Error('В архиве нет manifest.json. Нужен ZIP, подготовленный для импорта в InLife, а не обычный экспорт Buildin.')
  let archive: BuildinArchive
  try { archive = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(manifest)) }
  catch { throw new Error('В архиве повреждён manifest.json или неверна его кодировка. Подготовьте ZIP в UTF-8.') }

  if (!archive || archive.format !== 'listva-buildin-1' || !Array.isArray(archive.pages)
    || !Array.isArray(archive.databases) || !Array.isArray(archive.attachments)) {
    throw new Error('Этот ZIP не является архивом импорта Buildin.')
  }
  if ([...archive.pages, ...archive.databases, ...archive.attachments].some(item => !item || typeof item !== 'object')) {
    throw new Error('В архиве повреждена запись страницы, базы или вложения.')
  }
  const uniquePages = new Map<string, Page>()
  const warnings = Array.isArray(archive.warnings) ? archive.warnings.filter(item => typeof item === 'string') : []
  for (const input of archive.pages) {
    if (!validStoredBlocks(input.blocks, editorSchema.blockSchema)) {
      throw new Error('В архиве повреждён блок страницы «' + (typeof input.title === 'string' ? input.title : 'Без названия') + '».')
    }
    const page = typeof input.title === 'string' ? { ...input, title: normalizeBuildinTitle(input.title) } : input
    const previous = uniquePages.get(page.id)
    if (previous && !sameJson(previous, page)) throw new Error('Архив содержит разные страницы с одним идентификатором.')
    if (!previous) uniquePages.set(page.id, page)
  }
  if (uniquePages.size < archive.pages.length) warnings.push('Одинаковые записи одной страницы в архиве объединены.')
  archive = { ...archive, pages: [...uniquePages.values()], warnings }
  const pages = new Set(uniquePages.keys())
  const databases = new Set(archive.databases.map(database => database.id))
  if (archive.space && (typeof archive.space.id !== 'string' || typeof archive.space.name !== 'string')) {
    throw new Error('В архиве отсутствуют корректные данные пространства.')
  }
  for (const database of archive.databases) {
    if (!Array.isArray(database.fields) || database.fields.some(field => !field || typeof field.id !== 'string' || !field.id ||
      typeof field.name !== 'string' || typeof field.kind !== 'string') ||
      !Array.isArray(database.rows) || database.rows.some(row => !row || typeof row.id !== 'string' || !row.id ||
        typeof row.pageId !== 'string' || !row.cells || typeof row.cells !== 'object' || Array.isArray(row.cells))) {
      throw new Error('В архиве повреждены поля или записи базы «' + (typeof database.name === 'string' ? database.name : 'Без названия') + '».')
    }
    if (database.templates !== undefined && !validStoredRecordTemplates(database.templates, editorSchema.blockSchema)) {
      throw new Error('В архиве повреждён шаблон записи базы «' + database.name + '».')
    }
  }
  if (pages.size !== archive.pages.length || databases.size !== archive.databases.length
    || archive.pages.some(page => !idPattern.test(page.id) || typeof page.title !== 'string'
      || !Array.isArray(page.blocks) || !Array.isArray(page.databaseIds)
      || (page.parentId !== null && !pages.has(page.parentId)) || page.parentId === page.id
      || page.databaseIds.some(id => !databases.has(id)))
    || archive.databases.some(database => !idPattern.test(database.id) || typeof database.name !== 'string'
      || new Set(database.fields.map(field => field.id)).size !== database.fields.length
      || new Set(database.rows.map(row => row.id)).size !== database.rows.length
      || new Set(database.rows.map(row => row.pageId)).size !== database.rows.length
      || database.rows.some(row => !pages.has(row.pageId)))) {
    throw new Error('Архив содержит повреждённые ссылки или повторяющиеся идентификаторы.')
  }
  if (hasPageParentCycle(uniquePages.values())) throw new Error('В архиве циклическая вложенность страниц. Импорт остановлен.')
  for (const database of archive.databases) if (hasRecordParentCycle(database.rows)) {
    throw new Error('В базе «' + database.name + '» циклическая вложенность записей. Импорт остановлен.')
  }
  for (const attachment of archive.attachments) {
    if (!filePattern.test(attachment.id) || typeof attachment.name !== 'string' || typeof attachment.mime !== 'string'
      || !Number.isSafeInteger(attachment.size) || attachment.size < 0) {
      throw new Error('Архив содержит неполное вложение.')
    }
  }
  if (new Set(archive.attachments.map(attachment => attachment.id)).size !== archive.attachments.length) {
    throw new Error('В архиве есть повторяющиеся вложения.')
  }
  return { archive: { ...archive,
    databases: archive.databases.map(database => ({ ...normalizeBuildinDatabase(database), name: normalizeBuildinTitle(database.name) })) }, file }
}

export async function uploadBuildinFiles(scope: string, imported: Awaited<ReturnType<typeof readBuildinArchive>>,
  progress: (done: number, total: number) => void) {
  const local = isLocalScope(scope)
  const storage = cloud?.storage.from('attachments')
  if (!local && !storage) throw new Error('Облако InLife недоступно.')
  const { archive, file } = imported
  const remaining = new Map(archive.attachments.map(attachment => ['files/' + attachment.id, attachment]))
  if (remaining.size !== archive.attachments.length) throw new Error('В архиве есть повторяющиеся вложения.')
  if (!remaining.size) return
  let completed = 0
  async function upload(attachment: Attachment, bytes: Uint8Array<ArrayBuffer>) {
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))
    if (Array.from(digest, value => value.toString(16).padStart(2, '0')).join('') !== attachment.id) {
      throw new Error('Контрольная сумма вложения не совпала: ' + attachment.name)
    }
    const chunks = Math.max(1, Math.ceil(bytes.length / IMPORT_CHUNK_BYTES))
    for (let index = 0; index < chunks; index++) {
      const part = chunks === 1 ? bytes : bytes.subarray(index * IMPORT_CHUNK_BYTES, (index + 1) * IMPORT_CHUNK_BYTES)
      const id = 'buildin-' + attachment.id + (chunks === 1 ? '' : '-' + index)
      const contentType = chunks === 1 ? attachment.mime || 'application/octet-stream' : 'application/octet-stream'
      if (local) {
        await writeLocal('attachments', id, new Blob([part], { type: contentType }))
        continue
      }
      for (let attempt = 0; ; attempt++) {
        const { error } = await storage!.upload(scope + '/' + id, part, { contentType })
        if (!error) break
        const status = 'statusCode' in error ? Number(error.statusCode) : undefined
        if (status === 409) break
        if (attempt === 2 || !(status === 408 || status === 429 || (status && status >= 500) || error.name === 'StorageUnknownError')) {
          throw new Error(attachment.name + ' · ' + error.message)
        }
        await new Promise(resolve => setTimeout(resolve, 750 * 2 ** attempt))
      }
    }
    progress(++completed, archive.attachments.length)
  }

  await readZip(file, name => remaining.get(name)?.size, async (name, bytes) => {
      const attachment = remaining.get(name)
      if (!attachment || bytes.length !== attachment.size) throw new Error('Архив содержит неполное вложение.')
      await upload(attachment, bytes)
      remaining.delete(name)
  }, () => !remaining.size)
  if (remaining.size) throw new Error('Архив содержит неполные вложения.')
}

export async function buildinSpaceId(archive: BuildinArchive) {
  if (archive.space?.id === 'buildin-selected-pages') {
    throw new Error('Для выбранных страниц Buildin укажите конкретное пространство InLife: источник не сообщил идентификатор своего пространства.')
  }
  const ids = [...archive.pages.map(page => page.id), ...archive.databases.map(database => database.id)].sort()
  const identity = archive.space?.id ? 'source:' + archive.space.id : 'legacy:' + ids.join('\n')
  const sum = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(identity))
  const hex = Array.from(new Uint8Array(sum), byte => byte.toString(16).padStart(2, '0')).join('')
  return 'space-' + [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20, 32)].join('-')
}

function alignBuildinFieldKeys(source: Database, existing: Database) {
  function uniqueFields(fields: Database['fields']) {
    const byKey = new Map<string, Database['fields'][number] | null>()
    for (const field of fields) {
      const key = buildinPropertyKey(field.id)
      byKey.set(key, byKey.has(key) ? null : field)
    }
    return byKey
  }
  const known = uniqueFields(existing.fields)
  const aliases = new Map<string, string>()
  for (const [key, incoming] of uniqueFields(source.fields)) {
    const local = known.get(key)
    if (incoming && local && incoming.id !== local.id && incoming.kind === local.kind) aliases.set(incoming.id, local.id)
  }
  if (!aliases.size) return source

  const fieldKey = (id: string) => aliases.get(id) ?? id
  const optional = (id?: string) => id ? fieldKey(id) : id
  const cells = new Map(aliases)
  for (const [id, target] of aliases) cells.set(partialBuildinRelationKey(id), partialBuildinRelationKey(target))
  const rekey = <T>(record: Record<string, T>, key: (value: string) => string) =>
    Object.fromEntries(Object.entries(record).map(([id, value]) => [key(id), value]))
  const rule = <T extends { fieldId: string }>(item: T) => ({ ...item, fieldId: fieldKey(item.fieldId) })
  return {
    ...source,
    fields: source.fields.map(field => ({ ...field, id: fieldKey(field.id), relationId: optional(field.relationId) })),
    rows: source.rows.map(row => ({ ...row, cells: rekey(row.cells, id => cells.get(id) ?? id) })),
    views: source.views?.map(view => ({
      ...view, displayFieldId: optional(view.displayFieldId), endFieldId: optional(view.endFieldId),
      metricFieldId: optional(view.metricFieldId), calendarColorFieldId: optional(view.calendarColorFieldId),
      fieldOrder: view.fieldOrder?.map(fieldKey), hiddenFieldIds: view.hiddenFieldIds?.map(fieldKey), pinnedFieldIds: view.pinnedFieldIds?.map(fieldKey),
      columnWidths: view.columnWidths && rekey(view.columnWidths, fieldKey),
      columnCalculations: view.columnCalculations && rekey(view.columnCalculations, fieldKey),
      filters: view.filters?.map(rule), filterGroups: view.filterGroups?.map(group => ({ ...group, rules: group.rules.map(rule) })),
      sorts: view.sorts?.map(rule), filter: view.filter && rule(view.filter), sort: view.sort && rule(view.sort),
      boardGroup: view.boardGroup && { ...view.boardGroup, fieldId: optional(view.boardGroup.fieldId) },
      boardSubgroup: view.boardSubgroup && { ...view.boardSubgroup, fieldId: optional(view.boardSubgroup.fieldId) },
    })),
  }
}

export function mergeBuildinWorkspace(current: Workspace, archive: BuildinArchive, repairDates = false): Workspace {
  const pageIds = new Set(current.pages.map(page => page.id))
  const databaseIds = new Set(current.databases.map(database => database.id))
  const pages = archive.pages.filter(page => !pageIds.has(page.id)).map(page => ({ ...page, title: normalizeBuildinTitle(page.title) }))
  const incomingPages = new Map(archive.pages.map(page => [page.id, page]))
  let pagesUpdated = false
  const retained = current.pages.map(page => {
    const source = incomingPages.get(page.id)
    if (!source) return page
    const cleaned = normalizeBuildinTitle(page.title)
    let next = cleaned !== page.title && normalizeBuildinTitle(source.title) === cleaned ? { ...page, title: cleaned } : page
    const prefix = page.buildinPartialPrefix
    if (!page.trashed && prefix === page.blocks.length && source.blocks.length >= prefix &&
        sameJson(page.blocks, source.blocks.slice(0, prefix))) {
      const suffix = source.blocks.slice(prefix)
      if (suffix.length || source.buildinPartialPrefix !== prefix) {
        next = { ...next, blocks: [...page.blocks, ...suffix], buildinPartialPrefix: source.buildinPartialPrefix }
      }
    }
    pagesUpdated ||= next !== page
    return next
  })
  const incoming = new Map(archive.databases.map(database => [database.id, database]))
  let updated = false
  const existing = current.databases.map(database => {
    const archiveDatabase = incoming.get(database.id)
    if (!archiveDatabase) return database
    const source = alignBuildinFieldKeys(archiveDatabase, database)
    const fields = new Set(database.fields.map(field => field.id))
    const extraFields = source.fields.filter(field => !fields.has(field.id))
    const dates = [...database.fields, ...extraFields].filter(field => field.kind === 'date').map(field => field.id)
    const rowsByPage = new Map(source.rows.map(row => [row.pageId, row]))
    const rowIds = new Set(database.rows.map(row => row.id))
    const rowPages = new Set(database.rows.map(row => row.pageId))
    const additions = source.rows.filter(row => !rowIds.has(row.id) && !rowPages.has(row.pageId))
    const addedKeys = extraFields.flatMap(field => field.kind === 'relation'
      ? [field.id, partialBuildinRelationKey(field.id)] : [field.id])
    const sourceFields = new Map(source.fields.map(field => [field.id, field]))
    const relations = database.fields.filter(field => {
      const match = sourceFields.get(field.id)
      return field.kind === 'relation' && match?.kind === 'relation' && match.targetDatabaseId === field.targetDatabaseId
    })
    const rows = addedKeys.length || relations.length || (repairDates && dates.length) ? database.rows.map(row => {
      const candidate = rowsByPage.get(row.pageId)
      if (!candidate) return row
      const cells: Record<string, Cell> = {}
      for (const id of addedKeys) {
        if (!Object.hasOwn(row.cells, id) && Object.hasOwn(candidate.cells, id)) cells[id] = candidate.cells[id]
      }
      if (repairDates) for (const id of dates) {
        const value = candidate.cells[id]
        if ((row.cells[id] === undefined || row.cells[id] === '') && typeof value === 'string' && value) cells[id] = value
      }
      const cleared: string[] = []
      for (const { id } of relations) {
        const marker = partialBuildinRelationKey(id)
        const previous = row.cells[id], next = candidate.cells[id]
        if (!Array.isArray(previous) || !Array.isArray(next) || Object.hasOwn(candidate.cells, marker) ||
          row.cells[marker] !== JSON.stringify(previous) || !previous.every(item => next.includes(item))) continue
        cells[id] = [...new Set([...previous, ...next])]
        cleared.push(marker)
      }
      if (!Object.keys(cells).length) return row
      const updatedCells = { ...row.cells, ...cells }
      for (const marker of cleared) delete updatedCells[marker]
      return { ...row, cells: updatedCells }
    }) : database.rows
    const views = database.views?.length ? database.views : source.views?.length ? source.views : database.views
    if (extraFields.length || additions.length || views !== database.views || rows.some((row, i) => row !== database.rows[i])) {
      updated = true
      return { ...database, fields: [...database.fields, ...extraFields], rows: [...rows, ...additions], ...(views ? { views } : {}) }
    }
    return database
  })
  const databases = archive.databases.filter(database => !databaseIds.has(database.id))
  if (!pages.length && !databases.length && !updated && !pagesUpdated) return current
  return prepareWorkspaceBlocks(normalizeWorkspaceDates({
    ...current, pages: [...retained, ...pages], databases: [...existing, ...databases],
  }))
}
