import type { BuildinArchive } from './buildinImport'
import type { NoteBlock } from './editorSchema'
import type { Database, Page } from './model'
import { buildinPropertyKey } from './buildinIds.ts'
import { sameJson } from './workspacePatch.ts'

export const directFileLimit = 8 * 1024 * 1024

// Buildin omits the original name in some file blocks but encodes it in the object key.
export function buildinAttachmentName(key: string) {
  if (!key.startsWith('s3/')) return ''
  const segment = key.slice(key.lastIndexOf('/') + 1)
  let name = segment
  try { name = decodeURIComponent(segment.replace(/\+/g, ' ')) } catch { }
  return name && name !== '.' && name !== '..' && !/[\/\\\u0000-\u001f\u007f]/.test(name) ? name : ''
}
type Reader = (blockOrPageId: string, key: string, propertyId?: string) => Promise<unknown>
type AssetName = { key: string; name: string }
export type DirectFile = AssetName & ({
  block: NoteBlock; pageId: string; blockId: string
  type: 'image' | 'file' | 'video' | 'audio'; caption: string
} | {
  databaseId: string; pageId: string; sourcePageId: string; propertyId: string
  index: number; original: string
})
type Replacement = { before: NoteBlock; after: NoteBlock }
type CellRepair = { pageId: string; fieldId: string; index: number; before: string; after: string }
const files = new WeakMap<BuildinArchive, { pending: DirectFile[]; saved: Map<string, Map<string, string>> }>()
const repairs = new WeakMap<BuildinArchive, Map<string, Map<string, Replacement>>>()
const cellRepairs = new WeakMap<BuildinArchive, Map<string, CellRepair[]>>()

export function rememberDirectBuildinFiles(archive: BuildinArchive, pending: DirectFile[]) {
  if (pending.length) files.set(archive, { pending, saved: new Map() })
}

export function directBuildinFileCount(archive: BuildinArchive) {
  return files.get(archive)?.pending.length ?? 0
}

function decodeFile(payload: unknown, name: string) {
  if (!payload || typeof payload !== 'object') return
  const { base64, mime } = payload as { base64?: unknown; mime?: unknown }
  if (typeof base64 !== 'string' || base64.length > Math.ceil(directFileLimit / 3) * 4) return
  let decoded: string
  try { decoded = atob(base64) } catch { return }
  if (decoded.length > directFileLimit) return
  const type = typeof mime === 'string' ? mime.trim().toLowerCase() : ''
  const bytes = new Uint8Array(decoded.length)
  for (let i = 0; i < bytes.length; i++) bytes[i] = decoded.charCodeAt(i)
  return new File([bytes], name, {
    type: /^[a-z0-9][a-z0-9!#$&^_.+-]*\/[a-z0-9][a-z0-9!#$&^_.+-]*$/.test(type)
      ? type : 'application/octet-stream',
  })
}

export async function materializeDirectBuildinFiles(archive: BuildinArchive, scope: string,
  save: (file: File) => Promise<string>, progress: (done: number) => void, read: Reader) {
  const transfer = files.get(archive)
  if (!transfer) return { archive, missed: 0 }
  const saved = transfer.saved.get(scope) ?? new Map()
  transfer.saved.set(scope, saved)
  const replacements = new Map<NoteBlock, NoteBlock>()
  const changes = new Map<string, Map<string, Replacement>>()
  const cells = new Map<string, CellRepair[]>()
  const active = new Map<string, Promise<string | undefined>>()
  let missed = 0
  let completed = 0
  async function transferFile(source: DirectFile) {
    let url = saved.get(source.key)
    // A denied occurrence can still be readable through the next occurrence.
    while (!url && active.has(source.key)) url = await active.get(source.key)
    if (url) return url
    const request = (async () => {
      const payload = 'block' in source ? await read(source.blockId, source.key)
        : await read(source.sourcePageId, source.key, source.propertyId)
      const file = decodeFile(payload, source.name)
      if (!file) return undefined
      const location = await save(file)
      saved.set(source.key, location)
      return location
    })().finally(() => active.delete(source.key))
    active.set(source.key, request)
    return await request
  }
  // Reuse a freed slot immediately, but wait for all in-flight saves before throwing.
  const pending = transfer.pending
  const urls: (string | undefined)[] = new Array(pending.length)
  let cursor = 0
  let failure: { reason: unknown } | undefined
  async function worker() {
    while (!failure && cursor < pending.length) {
      const index = cursor++
      try {
        urls[index] = await transferFile(pending[index])
        progress(++completed)
      } catch (reason) { failure ??= { reason } }
    }
  }
  await Promise.all(Array.from({ length: Math.min(3, urls.length) }, worker))
  if (failure) throw failure.reason
  pending.forEach((source, index) => applyFile(source, urls[index]))
  function applyFile(source: DirectFile, url: string | undefined) {
    if (!url) missed++
    else if ('block' in source) {
      const after: NoteBlock = { type: source.type, id: source.block.id,
        props: { url, name: source.name, caption: source.caption }, children: source.block.children }
      replacements.set(source.block, after)
      if (source.block.id) {
        const byBlock = changes.get(source.pageId) ?? new Map()
        byBlock.set(source.block.id, { before: source.block, after })
        changes.set(source.pageId, byBlock)
      }
    }
    else {
      const byDatabase = cells.get(source.databaseId) ?? []
      byDatabase.push({ pageId: source.pageId, fieldId: source.propertyId, index: source.index,
        before: source.original, after: JSON.stringify({ name: source.name, source: url }) })
      cells.set(source.databaseId, byDatabase)
    }
  }
  if (!replacements.size && !cells.size) return { archive, missed }
  const visit = (blocks: NoteBlock[]): NoteBlock[] => blocks.map(block => {
    const next = replacements.get(block) ?? block
    return next.children?.length ? { ...next, children: visit(next.children) } : next
  })
  const ready = { ...archive, pages: replacements.size ? archive.pages.map(page => ({ ...page, blocks: visit(page.blocks) })) : archive.pages,
    databases: cells.size ? archive.databases.map(database => repairCellFiles(database, cells.get(database.id))) : archive.databases }
  repairs.set(ready, changes)
  cellRepairs.set(ready, cells)
  return { archive: ready, missed }
}

export function restoreDirectBuildinFiles(archive: BuildinArchive, page: Page) {
  const changes = repairs.get(archive)?.get(page.id)
  if (!changes || page.trashed) return page
  function visit(blocks: NoteBlock[]): NoteBlock[] {
    let modified = false
    const next = blocks.map(block => {
      const repair = block.id ? changes!.get(block.id) : undefined
      const children = block.children?.length ? visit(block.children) : block.children
      if (block.type === 'paragraph' && repair && sameJson(block.content, repair.before.content) &&
          Object.values(block.props ?? {}).every(value => value === undefined || value === 'default' || value === 'left')) {
        modified = true
        return { ...repair.after, children }
      }
      if (block.children === children) return block
      modified = true
      return { ...block, children }
    })
    return modified ? next : blocks
  }
  const blocks = visit(page.blocks)
  return blocks === page.blocks ? page : { ...page, blocks }
}

function repairCellFiles(database: Database, repairs?: CellRepair[]) {
  if (!repairs?.length) return database
  const fields = new Map(database.fields.filter(field => field.kind === 'files').map(field => [buildinPropertyKey(field.id), field.id]))
  const byPage = new Map<string, CellRepair[]>()
  for (const repair of repairs) {
    const next = byPage.get(repair.pageId) ?? []
    next.push(repair)
    byPage.set(repair.pageId, next)
  }
  let changed = false
  const rows = database.rows.map(row => {
    let values = row.cells
    for (const repair of byPage.get(row.pageId) ?? []) {
      const fieldId = fields.get(buildinPropertyKey(repair.fieldId))
      if (!fieldId) continue
      const cell = values[fieldId]
      if (!Array.isArray(cell) || cell[repair.index] !== repair.before) continue
      if (values === row.cells) values = { ...values }
      const next = [...cell]
      next[repair.index] = repair.after
      values[fieldId] = next
    }
    if (values === row.cells) return row
    changed = true
    return { ...row, cells: values }
  })
  return changed ? { ...database, rows } : database
}

export function restoreDirectBuildinFileCells(archive: BuildinArchive, database: Database) {
  return repairCellFiles(database, cellRepairs.get(archive)?.get(database.id))
}
