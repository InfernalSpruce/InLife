export type AttachmentPreview = { status: 'loading' | 'error' } | { status: 'ready'; url: string }

export function watchAttachmentPreview(events: EventTarget, resolve: () => Promise<string>,
  publish: (state: AttachmentPreview) => void, reconnect: boolean, online: () => boolean) {
  let alive = true
  let request = 0
  let renewed = false
  let state: AttachmentPreview = { status: 'loading' }

  function show(next: AttachmentPreview) {
    state = next
    publish(next)
  }

  function load() {
    const attempt = ++request
    show({ status: 'loading' })
    void Promise.resolve().then(resolve).then(url => {
      if (alive && attempt === request) show(url ? { status: 'ready', url } : { status: 'error' })
    }, () => {
      if (alive && attempt === request) show({ status: 'error' })
    })
  }

  function onOnline() {
    renewed = false
    if (state.status !== 'ready') load()
  }

  if (reconnect) events.addEventListener('online', onOnline)
  load()

  return {
    failed(url: string) {
      if (!alive || state.status !== 'ready' || state.url !== url) return
      if (reconnect && !renewed && online()) {
        renewed = true
        load()
      } else show({ status: 'error' })
    },
    close() {
      alive = false
      if (reconnect) events.removeEventListener('online', onOnline)
    },
  }
}

export function shareAttachmentRead(
  pending: Map<string, Promise<string>>, key: string, load: () => Promise<string>,
) {
  const cached = pending.get(key)
  if (cached) return cached
  const request = Promise.resolve().then(load).then(url => {
    pending.delete(key)
    return url
  }, error => {
    pending.delete(key)
    throw error
  })
  pending.set(key, request)
  return request
}

export type AttachmentUrlEntry = {
  promise: Promise<string>; consumers: number; url?: string; timer?: ReturnType<typeof setTimeout>
}

// Keep a blob alive while any editor/preview is displaying it. The short grace period
// also covers downloads and React remounts without retaining every opened file forever.
export function leaseAttachmentRead(cache: Map<string, AttachmentUrlEntry>, key: string, load: () => Promise<string>,
  dispose = (url: string) => URL.revokeObjectURL(url), grace = 10_000) {
  let entry = cache.get(key)
  if (!entry) {
    const created: AttachmentUrlEntry = { consumers: 0, promise: Promise.resolve().then(load).then(url => {
      created.url = url
      if (cache.get(key) !== created) dispose(url)
      return url
    }, error => {
      if (cache.get(key) === created) cache.delete(key)
      throw error
    }) }
    cache.set(key, created)
    entry = created
  }
  const active = entry
  clearTimeout(active.timer)
  active.consumers++
  let released = false
  return { promise: active.promise, release: () => {
    if (released) return
    released = true
    if (--active.consumers || cache.get(key) !== active) return
    active.timer = setTimeout(() => {
      if (active.consumers || cache.get(key) !== active) return
      cache.delete(key)
      if (active.url) dispose(active.url)
    }, grace)
  } }
}
