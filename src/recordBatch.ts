import type { Cell, Database, Field, Row, Workspace } from './model'
import { computedKinds } from './fieldValues'
import { visibleWorkspacePages } from './pageBranches'
import { applyRecordCellEdits, mirrorRecordRelations } from './relationCleanup'

export type BatchMode = 'replace' | 'add' | 'remove' | 'clear'
type FieldChange = { rowId: string; before?: Cell; after?: Cell }
export type RecordBatch = { fieldId: string; kind: Field['kind']; changes: FieldChange[] }

export function canBatchEdit(field: Field) {
  return !computedKinds.has(field.kind) && field.kind !== 'button' && field.kind !== 'files'
}

export function multipleValues(field: Field) {
  return field.kind === 'multi-select' || field.kind === 'relation'
}

function equal(left?: Cell, right?: Cell) {
  return Array.isArray(left) && Array.isArray(right)
    ? left.length === right.length && left.every((item, index) => item === right[index])
    : left === right
}

export function makeRecordBatch(database: Database, pageIds: string[], field: Field, mode: BatchMode, value?: Cell): RecordBatch {
  const selected = new Set(pageIds)
  const changes = database.rows.flatMap(row => {
    if (!selected.has(row.pageId)) return []
    const before = row.cells[field.id]
    let after = mode === 'clear' ? undefined : value
    if ((mode === 'add' || mode === 'remove') && multipleValues(field) && Array.isArray(value)) {
      const current = Array.isArray(before) ? before : typeof before === 'string' && before ? [before] : []
      const other = new Set(value)
      after = mode === 'add' ? [...new Set([...current, ...other])] : current.filter(item => !other.has(item))
      if (!after.length) after = undefined
    }
    return equal(before, after) ? [] : [{ rowId: row.id, before, after }]
  })
  return { fieldId: field.id, kind: field.kind, changes }
}

export function changeRecordBatch(workspace: Workspace, databaseId: string, batch: RecordBatch,
  undo: boolean, author?: string) {
  const database = workspace.databases.find(item => item.id === databaseId)
  const field = database?.fields.find(item => item.id === batch.fieldId && item.kind === batch.kind)
  if (!database || !field || !canBatchEdit(field) || !batch.changes.length) return { workspace, applied: [] as FieldChange[] }
  const changes = new Map(batch.changes.map(change => [change.rowId, change]))
  const visible = new Set(visibleWorkspacePages(workspace.pages).map(page => page.id))
  const changedPages = new Set<string>()
  const applied: FieldChange[] = []
  const mirrored: { before: Row; after: Row }[] = []
  const rows = database.rows.map(row => {
    const difference = changes.get(row.id)
    if (!difference || !visible.has(row.pageId)) return row
    if (!equal(row.cells[field.id], undo ? difference.after : difference.before)) return row
    const next = undo ? difference.before : difference.after
    const cells = applyRecordCellEdits(database.fields, row.cells, { [field.id]: next })
    changedPages.add(row.pageId)
    applied.push(difference)
    const edited = { ...row, cells }
    if (field.kind === 'relation') mirrored.push({ before: row, after: edited })
    return edited
  })
  if (!applied.length) return { workspace, applied }
  const editedAt = new Date().toISOString()
  return { applied, workspace: mirrorRecordRelations({ ...workspace,
    databases: workspace.databases.map(item => item.id === database.id ? { ...item, rows } : item),
    pages: workspace.pages.map(page => changedPages.has(page.id) ? { ...page, editedAt, editedBy: author } : page),
  }, databaseId, mirrored) }
}
