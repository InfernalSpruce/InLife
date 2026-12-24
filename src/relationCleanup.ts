import { partialBuildinRelationKey, relationPageIds, type Cell, type Database, type Field, type Row, type Workspace } from './model.ts'
import { buildinPropertyKey } from './buildinIds.ts'
import { sameJson } from './workspacePatch.ts'

export function applyRecordCellEdits(fields: Field[], previous: Record<string, Cell>, edits: Record<string, Cell | undefined>) {
  const cells = { ...previous, ...edits }
  for (const id of Object.keys(edits)) if (edits[id] === undefined) delete cells[id]
  const changedRelations = new Set(fields.flatMap(field => field.kind === 'relation' &&
    Object.hasOwn(edits, field.id) && !sameJson(previous[field.id], edits[field.id]) ? [field.id] : []))
  for (const id of changedRelations) delete cells[partialBuildinRelationKey(id)]
  clearRollupSnapshots(fields, cells, changedRelations)
  return cells as Record<string, Cell>
}

function clearRollupSnapshots(fields: Field[], cells: Record<string, Cell | undefined>, changedRelations: Set<string>) {
  const changedSourceIds = new Set([...changedRelations].map(buildinPropertyKey))
  for (const field of fields) if (field.kind === 'rollup' && field.importedRollup &&
      field.relationId && changedSourceIds.has(buildinPropertyKey(field.relationId))) delete cells[field.id]
}

export function changeDatabaseField(database: Database, fieldId: string, update?: (field: Field) => Field): Database {
  const previous = database.fields.find(field => field.id === fieldId)
  if (!previous) return database
  const next = update?.(previous)
  if (next === previous) return database
  const fields = next ? database.fields.map(field => field.id === fieldId ? next : field)
    : database.fields.filter(field => field.id !== fieldId)
  const invalid = new Set<string>()
  if (!next) invalid.add(fieldId)
  if (previous.kind === 'relation' && (next?.kind !== 'relation' || next.targetDatabaseId !== previous.targetDatabaseId)) {
    invalid.add(partialBuildinRelationKey(fieldId))
    const source = buildinPropertyKey(fieldId)
    for (const field of fields) if (field.kind === 'rollup' && field.importedRollup &&
      field.relationId && buildinPropertyKey(field.relationId) === source) invalid.add(field.id)
  }
  return clearCellKeys({ ...database, fields }, invalid)
}

function clearCellKeys(database: Database, invalid: Set<string>): Database {
  if (!invalid.size) return database
  function clean<T extends { cells: Record<string, Cell> }>(item: T): T {
    if (![...invalid].some(id => Object.hasOwn(item.cells, id))) return item
    const cells = { ...item.cells }
    for (const id of invalid) delete cells[id]
    return { ...item, cells }
  }
  const rows = database.rows.map(clean)
  const templates = database.templates?.map(clean)
  if (rows.every((row, i) => row === database.rows[i]) &&
      (!templates || templates.every((template, i) => template === database.templates?.[i]))) return database
  return { ...database, rows, templates }
}

export function deleteWorkspaceField<T extends Pick<Workspace, 'databases'>>(workspace: T, databaseId: string, fieldId: string): T {
  const target = workspace.databases.find(database => database.id === databaseId)
  if (!target?.fields.some(field => field.id === fieldId)) return workspace
  // An explicit deletion invalidates imported results along known rollup dependencies;
  // an incomplete import still keeps its original snapshot.
  const key = (databaseId: string, fieldId: string) => JSON.stringify([databaseId, buildinPropertyKey(fieldId)])
  type Dependency = { databaseId: string; field: Field }
  const dependents = new Map<string, Dependency[]>()
  function register(databaseId: string, fieldId: string, dependent: Dependency) {
    const id = key(databaseId, fieldId)
    const group = dependents.get(id) ?? []
    group.push(dependent)
    dependents.set(id, group)
  }
  for (const database of workspace.databases) for (const field of database.fields) {
    if (field.kind !== 'rollup' || !field.relationId) continue
    const relation = database.fields.find(item => item.kind === 'relation' &&
      (item.id === field.relationId || field.importedRollup && buildinPropertyKey(item.id) === buildinPropertyKey(field.relationId!)))
    if (!relation) continue
    const dependent = { databaseId: database.id, field }
    register(database.id, relation.id, dependent)
    if (field.rollupOperation !== 'count' && relation.targetDatabaseId && field.rollupFieldId)
      register(relation.targetDatabaseId, field.rollupFieldId, dependent)
  }
  const affected = new Set([key(databaseId, fieldId)])
  const invalid = new Map<string, Set<string>>()
  for (const id of affected) for (const dependency of dependents.get(id) ?? []) {
    const { databaseId, field } = dependency
    affected.add(key(databaseId, field.id))
    if (field.importedRollup) {
      const fields = invalid.get(databaseId) ?? new Set<string>()
      fields.add(field.id)
      invalid.set(databaseId, fields)
    }
  }
  const databases = workspace.databases.map(database => {
    const current = database === target ? changeDatabaseField(database, fieldId) : database
    const keys = invalid.get(database.id)
    return keys ? clearCellKeys(current, keys) : current
  })
  return { ...workspace, databases }
}

export function pruneDeletedRelations(database: Database, removed: ReadonlySet<string>): Database {
  if (!removed.size) return database
  const relations = database.fields.filter(field => field.kind === 'relation')
  if (!relations.length) return database
  function clean<T extends { cells: Record<string, Cell> }>(item: T): T {
    let next = item.cells
    const changed = new Set<string>()
    for (const { id } of relations) {
      const value = item.cells[id]
      const ids = relationPageIds(value)
      const kept = ids.filter(pageId => !removed.has(pageId))
      if (kept.length === ids.length) continue
      if (next === item.cells) next = { ...item.cells }
      next[id] = kept
      changed.add(id)
      const marker = partialBuildinRelationKey(id)
      if (item.cells[marker] === JSON.stringify(value)) next[marker] = JSON.stringify(kept)
      else delete next[marker]
    }
    if (changed.size) clearRollupSnapshots(database.fields, next, changed)
    return next === item.cells ? item : { ...item, cells: next }
  }
  const rows = database.rows.map(clean)
  const templates = database.templates?.map(clean)
  if (rows.every((row, i) => row === database.rows[i]) &&
      (!templates || templates.every((template, i) => template === database.templates?.[i]))) return database
  return { ...database, rows, ...(templates ? { templates } : {}) }
}


export function mirrorRecordRelations<T extends Pick<Workspace, 'databases'>>(workspace: T, sourceId: string,
  edits: readonly { before?: Row; after: Row }[]): T {
  const source = workspace.databases.find(database => database.id === sourceId)
  if (!source || !edits.length) return workspace
  type LinkChange = { targetPage: string; sourcePage: string; field: Field; add: boolean }
  const pending = new Map<string, LinkChange[]>()
  for (const field of source.fields) {
    if (field.kind !== 'relation' || !field.pairedRelationId || !field.targetDatabaseId) continue
    const target = workspace.databases.find(database => database.id === field.targetDatabaseId)
    const inverse = target?.fields.find(candidate => candidate.kind === 'relation' &&
      candidate.targetDatabaseId === sourceId && candidate.pairedRelationId &&
      buildinPropertyKey(candidate.id) === buildinPropertyKey(field.pairedRelationId!) &&
      buildinPropertyKey(candidate.pairedRelationId) === buildinPropertyKey(field.id))
    if (!target || !inverse || target === source && inverse === field) continue
    const changes = pending.get(target.id) ?? []
    for (const { before, after } of edits) {
      const previous = new Set(relationPageIds(before?.cells[field.id]))
      const next = new Set(relationPageIds(after.cells[field.id]))
      for (const targetPage of previous) if (!next.has(targetPage)) changes.push({ targetPage, sourcePage: after.pageId, field: inverse, add: false })
      for (const targetPage of next) if (!previous.has(targetPage)) changes.push({ targetPage, sourcePage: after.pageId, field: inverse, add: true })
    }
    if (changes.length) pending.set(target.id, changes)
  }
  if (!pending.size) return workspace
  let changed = false
  const databases = workspace.databases.map(database => {
    const changes = pending.get(database.id)
    if (!changes) return database
    const byPage = new Map<string, LinkChange[]>()
    for (const edit of changes) {
      const pending = byPage.get(edit.targetPage)
      if (pending) pending.push(edit)
      else byPage.set(edit.targetPage, [edit])
    }
    const rows = database.rows.map(row => {
      const targets = byPage.get(row.pageId)
      if (!targets) return row
      const values = new Map<string, Set<string>>()
      for (const edit of targets) {
        const ids = values.get(edit.field.id) ?? new Set(relationPageIds(row.cells[edit.field.id]))
        if (edit.add) ids.add(edit.sourcePage)
        else ids.delete(edit.sourcePage)
        values.set(edit.field.id, ids)
      }
      const edits = Object.fromEntries([...values].flatMap(([id, ids]) => {
        const next = [...ids]
        return sameJson(relationPageIds(row.cells[id]), next) ? [] : [[id, next]]
      }))
      if (!Object.keys(edits).length) return row
      const cells = applyRecordCellEdits(database.fields, row.cells, edits)
      for (const id of Object.keys(edits)) {
        const marker = partialBuildinRelationKey(id)
        if (typeof row.cells[marker] === 'string' && row.cells[marker] === JSON.stringify(row.cells[id])) cells[marker] = JSON.stringify(cells[id])
      }
      return { ...row, cells }
    })
    if (rows.every((row, i) => row === database.rows[i])) return database
    changed = true
    return { ...database, rows }
  })
  return changed ? { ...workspace, databases } : workspace
}
