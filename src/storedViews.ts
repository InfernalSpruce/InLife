export function storedStringList(value: unknown): boolean {
  return Array.isArray(value) && value.every(item => typeof item === 'string')
}

function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

function items(value: unknown, valid: (item: unknown) => boolean): boolean {
  return value === undefined || Array.isArray(value) && value.every(valid)
}

function filter(value: unknown) {
  return record(value) && typeof value.fieldId === 'string' && typeof value.operator === 'string' &&
    typeof value.value === 'string'
}

function grouping(value: unknown) {
  return value === undefined || record(value) && [value.hiddenKeys, value.collapsedKeys]
    .every(keys => keys === undefined || storedStringList(keys))
}

export function validStoredViews(value: unknown): boolean {
  const ids = new Set<string>()
  return items(value, view => {
    if (!record(view) || typeof view.id !== 'string' || !view.id || ids.has(view.id) || typeof view.name !== 'string' ||
      (view.icon !== undefined && typeof view.icon !== 'string') ||
      ![view.fieldOrder, view.hiddenFieldIds, view.pinnedFieldIds].every(list => list === undefined || storedStringList(list)) ||
      !items(view.filters, filter) ||
      !items(view.filterGroups, group => record(group) && Array.isArray(group.rules) && group.rules.every(filter)) ||
      !items(view.sorts, sort => record(sort) && typeof sort.fieldId === 'string' && (sort.direction === 'asc' || sort.direction === 'desc')) ||
      !grouping(view.boardGroup) || !grouping(view.boardSubgroup)) return false
    ids.add(view.id)
    return true
  })
}

export function validStoredLinkedViews(value: unknown): boolean {
  return value === undefined || record(value) && Object.values(value).every(views => Array.isArray(views) && validStoredViews(views))
}
