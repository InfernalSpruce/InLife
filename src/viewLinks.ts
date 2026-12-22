import type { Page } from './model'

export function linkedViewId(placement: string) {
  const view = new URLSearchParams(location.search).get('view')
  return view?.startsWith(placement + '/') ? view.slice(placement.length + 1) : undefined
}

export function clearViewLink(placement: string) {
  if (!linkedViewId(placement)) return
  const url = new URL(location.href)
  url.searchParams.delete('view')
  history.replaceState(history.state, '', url)
}

export function carryDatabaseViews(source: Page, remaining: Page, before: Page, after: Page, moved: boolean): Page {
  let views = after.linkedViews
  for (const id of after.databaseIds) {
    if (!source.databaseIds.includes(id) || before.databaseIds.includes(id)) continue
    const sourceViews = source.linkedViews?.[id]
    if (sourceViews) {
      views = { ...views, [id]: structuredClone(sourceViews) }
    } else if (moved && !remaining.databaseIds.includes(id) && views && Object.hasOwn(views, id)) {
      views = { ...views }
      delete views[id]
    }
  }
  return views === after.linkedViews ? after : { ...after, linkedViews: views }
}
