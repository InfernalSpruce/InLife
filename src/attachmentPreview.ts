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
  pending: Map<string, Promise<string>>, key: string, load: () => Promise<string>, retain = false,
) {
  const cached = pending.get(key)
  if (cached) return cached
  const request = Promise.resolve().then(load).then(url => {
    if (!retain) pending.delete(key)
    return url
  }, error => {
    pending.delete(key)
    throw error
  })
  pending.set(key, request)
  return request
}
