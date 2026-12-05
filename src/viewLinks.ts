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
