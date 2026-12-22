export function pageHistoryOffset(entries: readonly { url: string | null }[], index: number, step: -1 | 1) {
  const current = entries[index]?.url
  if (!current) return 0
  const space = current.split('#', 1)[0]
  for (let next = index + step; next >= 0 && next < entries.length; next += step) {
    const url = entries[next].url
    if (!url || url.split('#', 1)[0] !== space) break
    if (url !== current) return next - index
  }
  return 0
}
