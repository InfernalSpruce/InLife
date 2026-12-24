function httpsLink(value: string) {
  try {
    const link = new URL(value.trim())
    return link.protocol === 'https:' && !link.username && !link.password && !link.port && link.href.length <= 2048 ? link : undefined
  } catch { return undefined }
}

export function mediaAddress(value: string) {
  try {
    const url = new URL(value.trim())
    return ['https:', 'http:'].includes(url.protocol) && !url.username && !url.password && url.href.length <= 2048 ? url.href : undefined
  } catch { return undefined }
}

function timestamp(value: string) {
  if (/^\d{1,7}$/.test(value)) return Number(value)
  const parts = /^(?:(\d{1,4})h)?(?:(\d{1,4})m)?(?:(\d{1,4})s)?$/i.exec(value)
  return parts ? Number(parts[1] ?? 0) * 3600 + Number(parts[2] ?? 0) * 60 + Number(parts[3] ?? 0) : 0
}

export function providerVideo(value: string) {
  const url = httpsLink(value)
  if (!url) return
  const path = url.pathname.split('/').filter(Boolean)
  const time = timestamp(url.searchParams.get('start') || url.searchParams.get('t') ||
    (/^#t=(.+)$/.exec(url.hash)?.[1] ?? ''))
  if (['youtu.be', 'youtube.com', 'www.youtube.com', 'm.youtube.com', 'youtube-nocookie.com', 'www.youtube-nocookie.com'].includes(url.hostname)) {
    const id = url.hostname === 'youtu.be' ? path[0] : path[0] === 'watch' ? url.searchParams.get('v')
      : ['embed', 'shorts', 'live', 'v'].includes(path[0]) ? path[1] : undefined
    if (!id || !/^[\w-]{11}$/.test(id)) return
    const frame = new URL('https://www.youtube-nocookie.com/embed/' + id)
    if (time) frame.searchParams.set('start', String(time))
    return { label: 'YouTube', iframe: frame.href, privateLink: false }
  }
  if (['vimeo.com', 'www.vimeo.com', 'player.vimeo.com'].includes(url.hostname)) {
    const [id, pathKey, ...extra] = url.hostname === 'player.vimeo.com' && path[0] === 'video' ? path.slice(1) : path
    const key = url.searchParams.get('h') || pathKey
    if (!/^\d{1,15}$/.test(id ?? '') || extra.length || (key && !/^[a-z0-9]{6,32}$/i.test(key))) return
    const frame = new URL('https://player.vimeo.com/video/' + id)
    if (key) frame.searchParams.set('h', key)
    if (time) frame.hash = 't=' + time + 's'
    return { label: 'Vimeo', iframe: frame.href, privateLink: !!key }
  }
  if (['rutube.ru', 'www.rutube.ru'].includes(url.hostname)) {
    const id = path[0] === 'video' ? (path[1] === 'private' ? path[2] : path[1])
      : path[0] === 'play' && path[1] === 'embed' ? path[2] : path[0] === 'shorts' ? path[1] : undefined
    const key = url.searchParams.get('p')
    if (!id || !/^[a-f0-9]{32}$/i.test(id) || (path[1] === 'private' && !key)) return
    const frame = new URL('https://rutube.ru/play/embed/' + id)
    if (key && /^[a-z0-9_-]{1,160}$/i.test(key)) frame.searchParams.set('p', key)
    if (time) frame.searchParams.set('t', String(time))
    return { label: 'RUTUBE', iframe: frame.href, privateLink: !!key || path[1] === 'private' }
  }
}

export const liveServices = {
  figma: { name: 'Figma', hint: 'Вставьте ссылку на файл Figma, прототип или доску FigJam.' },
  onedrive: { name: 'OneDrive', hint: 'Откройте OneDrive, выберите «Внедрить» и вставьте ссылку или код iframe. Используйте этот вариант для файлов с доступом по ссылке.' },
  codepen: { name: 'CodePen', hint: 'Вставьте ссылку на открытый Pen: исходный код и результат будут доступны в блоке.' },
  miro: { name: 'Miro', hint: 'Вставьте ссылку на доску с доступом на просмотр. Настройки доступа Miro не изменяются.' },
  spotify: { name: 'Spotify', hint: 'Вставьте ссылку на трек, плейлист, альбом, исполнителя, шоу или выпуск Spotify.' },
} as const

export type LiveService = keyof typeof liveServices

export function isLiveService(service: string): service is LiveService {
  return Object.hasOwn(liveServices, service)
}

export function liveServiceLink(service: string, value: string) {
  const url = httpsLink(value)
  if (!url) return
  let parts = url.pathname.split('/').filter(Boolean)
  if (service === 'figma' && ['figma.com', 'www.figma.com', 'embed.figma.com'].includes(url.hostname)) {
    const [segment, id] = parts
    if (!['design', 'file', 'proto', 'board', 'slides'].includes(segment) || !/^[a-z0-9]{8,64}$/i.test(id ?? '')) return
    const original = new URL('https://www.figma.com/' + (segment === 'file' ? 'design' : segment) + '/' + id)
    const iframe = new URL(original.href)
    iframe.hostname = 'embed.figma.com'
    iframe.searchParams.set('embed-host', 'inlife')
    for (const key of ['node-id', 'starting-point-node-id', 'page-id']) {
      const value = url.searchParams.get(key)
      if (value && /^[\w:-]{1,80}$/.test(value)) {
        original.searchParams.set(key, value)
        iframe.searchParams.set(key, value)
      }
    }
    return { original: original.href, iframe: iframe.href }
  }
  if (service === 'onedrive' && url.hostname === 'onedrive.live.com' && url.pathname === '/embed') {
    const id = url.searchParams.get('resid')
    const key = url.searchParams.get('authkey')
    if (!id || !/^[a-z0-9_-]{8,64}!\d{1,18}$/i.test(id) || (key && !/^[a-z0-9_!-]{1,160}$/i.test(key))) return
    const frame = new URL('https://onedrive.live.com/embed')
    frame.searchParams.set('resid', id)
    if (key) frame.searchParams.set('authkey', key)
    return { original: frame.href, iframe: frame.href }
  }
  if (service === 'codepen' && url.hostname === 'codepen.io') {
    const [user, kind, id] = parts
    if (parts.length !== 3 || !/^[a-z0-9_-]{1,80}$/i.test(user ?? '') ||
      !['pen', 'embed'].includes(kind) || !/^[a-z0-9]{1,64}$/i.test(id ?? '')) return
    const base = 'https://codepen.io/' + user
    return { original: base + '/pen/' + id, iframe: base + '/embed/' + id + '?default-tab=result' }
  }
  if (service === 'miro' && url.hostname === 'miro.com') {
    const [app, kind, board] = parts
    if (parts.length !== 3 || app !== 'app' || !['board', 'live-embed'].includes(kind) ||
      !/^[a-z0-9_-]{8,64}={0,2}$/i.test(board ?? '')) return
    return { original: 'https://miro.com/app/board/' + board + '/',
      iframe: 'https://miro.com/app/live-embed/' + board + '/?autoplay=true&embedMode=view_only_without_ui' }
  }
  if (service === 'spotify' && url.hostname === 'open.spotify.com') {
    if (/^intl-[a-z]{2}$/i.test(parts[0])) parts = parts.slice(1)
    if (parts[0] === 'embed') parts = parts.slice(1)
    const [kind, id] = parts
    if (parts.length !== 2 || !['track', 'playlist', 'album', 'artist', 'show', 'episode'].includes(kind) || !/^[a-z0-9]{22}$/i.test(id ?? '')) return
    return { original: 'https://open.spotify.com/' + kind + '/' + id, iframe: 'https://open.spotify.com/embed/' + kind + '/' + id }
  }
}
