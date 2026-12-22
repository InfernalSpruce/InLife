export const SELECTED_BUILDIN_PAGES = 'buildin-selected-pages'

export function buildinId(value: unknown) {
  if (typeof value !== 'string') return
  const id = value.toLowerCase()
  if (/^[\da-f]{32}$/.test(id)) return id.replace(/^(........)(....)(....)(....)(............)$/, '$1-$2-$3-$4-$5')
  return /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/.test(id) ? id : undefined
}

export const buildinPropertyKey = (id: string) => buildinId(id) ?? id
export const sameBuildinProperty = (a: string | undefined, b: string | undefined) =>
  a !== undefined && b !== undefined && buildinPropertyKey(a) === buildinPropertyKey(b)
