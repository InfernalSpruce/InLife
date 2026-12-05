export type DriveFile = { url: string; name: string; mimeType: string }
const validId = /^[a-zA-Z0-9_-]{1,256}$/
const nativeFiles: Record<string, string> = {
  document: 'application/vnd.google-apps.document',
  spreadsheets: 'application/vnd.google-apps.spreadsheet',
  presentation: 'application/vnd.google-apps.presentation',
  drawings: 'application/vnd.google-apps.drawing',
}

export function driveLink(value: string) {
  let link: URL
  try { link = new URL(value.trim()) } catch { return }
  if (link.protocol !== 'https:' || link.username || link.password || link.port) return
  const path = link.pathname.replace(/\/+$/, '')
  let id: string | null = null
  let kind = ''
  if (link.hostname === 'drive.google.com') {
    id = /^\/file\/(?:u\/\d+\/)?d\/([^/]+)(?:\/(?:view|preview|edit))?$/.exec(path)?.[1]
      ?? (path === '/open' ? link.searchParams.get('id') : null)
  } else if (link.hostname === 'docs.google.com') {
    const matched = /^\/(document|spreadsheets|presentation|drawings)\/(?:u\/\d+\/)?d\/([^/]+)(?:\/(?:edit|view|preview|copy))?$/.exec(path)
    kind = matched?.[1] ?? ''
    id = matched?.[2] ?? null
  }
  if (!id || !validId.test(id)) return
  const resourceKey = link.searchParams.get('resourcekey') ?? ''
  if (resourceKey && !validId.test(resourceKey)) return
  const original = new URL(kind ? 'https://docs.google.com/' + kind + '/d/' + id + '/edit' : 'https://drive.google.com/file/d/' + id + '/view')
  const preview = new URL('https://drive.google.com/file/d/' + id + '/preview')
  const hashGid = /^#gid=(\d{1,15})$/.exec(link.hash)?.[1]
  const gid = hashGid ?? link.searchParams.get('gid')
  if (kind === 'spreadsheets' && gid && /^\d{1,15}$/.test(gid)) {
    original.searchParams.set('gid', gid)
    original.hash = 'gid=' + gid
  }
  if (resourceKey) {
    original.searchParams.set('resourcekey', resourceKey)
    preview.searchParams.set('resourcekey', resourceKey)
  }
  return { id, resourceKey, original: original.href, preview: preview.href, hasEditor: !!kind, mimeType: nativeFiles[kind] ?? '' }
}
