import { partialBuildinRelationKey, type Cell, type Database, type Field } from './model.ts'
import { buildinPropertyKey } from './buildinIds.ts'
import { sameJson } from './workspacePatch.ts'

export function applyRecordCellEdits(fields: Field[], previous: Record<string, Cell>, edits: Record<string, Cell | undefined>) {
  const cells = { ...previous, ...edits }
  for (const id of Object.keys(edits)) if (edits[id] === undefined) delete cells[id]
  const changedRelations = new Set(fields.flatMap(field => field.kind === 'relation' &&
    Object.hasOwn(edits, field.id) && !sameJson(previous[field.id], edits[field.id]) ? [field.id] : []))
  for (const id of changedRelations) delete cells[partialBuildinRelationKey(id)]
  const changedSourceIds = new Set([...changedRelations].map(buildinPropertyKey))
  for (const field of fields) if (field.kind === 'rollup' && field.importedRollup &&
      field.relationId && changedSourceIds.has(buildinPropertyKey(field.relationId))) delete cells[field.id]
  return cells as Record<string, Cell>
}

export function pruneDeletedRelations(database: Database, removed: ReadonlySet<string>): Database {
  if (!removed.size) return database
  const relations = database.fields.filter(field => field.kind === 'relation')
  if (!relations.length) return database
  function clean<T extends { cells: Record<string, Cell> }>(item: T): T {
    let next = item.cells
    for (const { id } of relations) {
      const value = item.cells[id]
      if (!Array.isArray(value)) continue
      const kept = value.filter(pageId => !removed.has(pageId))
      if (kept.length === value.length) continue
      if (next === item.cells) next = { ...item.cells }
      next[id] = kept
      const marker = partialBuildinRelationKey(id)
      if (item.cells[marker] === JSON.stringify(value)) next[marker] = JSON.stringify(kept)
      else delete next[marker]
    }
    return next === item.cells ? item : { ...item, cells: next }
  }
  const rows = database.rows.map(clean)
  const templates = database.templates?.map(clean)
  if (rows.every((row, i) => row === database.rows[i]) &&
      (!templates || templates.every((template, i) => template === database.templates?.[i]))) return database
  return { ...database, rows, ...(templates ? { templates } : {}) }
}
