import { DismissibleDialog } from './DismissibleDialog'
import { useEffect, useRef, useState } from 'react'
import { ArrowDownToLine, X } from 'lucide-react'
import { androidVersion, fetchNewRelease, isNativeMessageSource } from './releaseUpdates'

type Release = NonNullable<Awaited<ReturnType<typeof fetchNewRelease>>>
type UpdateBridge = EventTarget & { postMessage: (message: string) => void }
const hiddenReleaseKey = 'inlife:hidden-update-banner'

function getBridge() {
  const host = window as Window & { inlifePortableUpdates?: boolean; inlifeLocalPreview?: boolean; chrome?: { webview?: UpdateBridge } }
  return host.inlifePortableUpdates === true && !host.inlifeLocalPreview ? host.chrome?.webview : undefined
}

export function useAppUpdates(beforeRestart: () => Promise<boolean>) {
  const [webUpdate, setWebUpdate] = useState(false)
  const [release, setRelease] = useState<Release | null>(null)
  const [hidden, setHidden] = useState(() => {
    try { return localStorage.getItem(hiddenReleaseKey) ?? '' } catch { return '' }
  })
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [notes, setNotes] = useState<Release | null>(null)
  const restart = useRef(beforeRestart)
  restart.current = beforeRestart
  const bridge = getBridge()
  const localPreview = (window as Window & { inlifeLocalPreview?: boolean }).inlifeLocalPreview === true
  const [androidPort, setAndroidPort] = useState<MessagePort>()
  useEffect(() => {
    if (!androidVersion) return
    let port: MessagePort | undefined
    function connect(event: MessageEvent) {
      if (!isNativeMessageSource(event.source, window) || event.data !== 'inlife:android-update' || !event.ports[0]) return
      port?.close()
      port = event.ports[0]
      port.onmessage = ({ data }) => {
        if (typeof data !== 'string' || !Object.hasOwn(messages, data)) return
        setMessage(messages[data])
        setBusy(data === 'permission')
      }
      setAndroidPort(port)
    }
    const messages: Record<string, string> = {
      permission: 'Разрешите InLife устанавливать обновления в настройках Android.',
      'permission-denied': 'Android не разрешил установку. Можно повторить попытку.',
      installer: 'Подтвердите обновление в окне установки Android.',
      failed: 'Не удалось скачать или проверить обновление. Повторите попытку.',
    }
    window.addEventListener('message', connect)
    return () => { window.removeEventListener('message', connect); port?.close() }
  }, [])

  useEffect(() => {
    if (localPreview) return
    const controller = new AbortController()
    const script = document.querySelector<HTMLScriptElement>('script[type="module"][src^="/assets/index-"]')
    const loaded = script?.getAttribute('src')
    let pending = false
    const check = async () => {
      if (pending || document.hidden || !navigator.onLine) return
      pending = true
      try {
        const next = await fetchNewRelease(controller.signal)
        if (!controller.signal.aborted && next) setRelease(next)
      } catch { }
      finally { pending = false }
    }
    const checkSite = async () => {
      if (bridge || androidVersion || !loaded || document.hidden || !navigator.onLine) return
      try {
        const response = await fetch('/index.html', { cache: 'no-store', signal: controller.signal })
        if (!response.ok) return
        const remote = (await response.text()).match(/src="(\/assets\/index-[\w-]+\.js)"/)?.[1]
        if (remote && remote !== loaded) setWebUpdate(true)
      } catch { }
    }
    const native = () => setWebUpdate(true)
    const visible = () => { void checkSite() }
    const first = window.setTimeout(check, 5000)
    const releases = window.setInterval(check, 3_600_000)
    const sites = window.setInterval(checkSite, 120_000)
    document.addEventListener('visibilitychange', visible)
    window.addEventListener('online', check)
    window.addEventListener('inlife-update', native)
    document.documentElement.dataset.inlifeUpdateUi = 'true'
    return () => {
      controller.abort()
      window.clearTimeout(first)
      window.clearInterval(releases)
      window.clearInterval(sites)
      document.removeEventListener('visibilitychange', visible)
      window.removeEventListener('online', check)
      window.removeEventListener('inlife-update', native)
      delete document.documentElement.dataset.inlifeUpdateUi
    }
  }, [bridge, localPreview])

  useEffect(() => {
    const onMessage = async (event: Event) => {
      const result = (event as MessageEvent).data
      if (result === 'inlife:update:failed') {
        setMessage('Не удалось установить обновление. Текущая версия доступна, можно повторить попытку.')
        setBusy(false)
      }
      if (result !== 'inlife:update:ready') return
      setMessage('Сохраняем правки…')
      try {
        if (!await restart.current()) throw new Error()
        setMessage('Перезапускаем InLife…')
        bridge?.postMessage('inlife:apply-update')
      } catch {
        setMessage('Правки ещё сохраняются. Повтори попытку через несколько секунд.')
        setBusy(false)
      }
    }
    bridge?.addEventListener('message', onMessage)
    return () => bridge?.removeEventListener('message', onMessage)
  }, [bridge])

  async function update() {
    if (busy) return
    if (androidPort && release?.androidDigest) {
      setBusy(true)
      try {
        if (!await restart.current()) throw new Error()
        setMessage('Скачиваем и проверяем APK…')
        androidPort.postMessage(release.tag + ' ' + release.androidDigest)
      } catch {
        setMessage('Не удалось подготовить обновление. Повторите попытку.')
        setBusy(false)
      }
    } else if (webUpdate) {
      setBusy(true)
      try {
        if (await restart.current()) location.reload()
        else throw new Error()
      } catch {
        setMessage('Правки ещё сохраняются. Повтори попытку через несколько секунд.')
        setBusy(false)
      }
    } else if (bridge && release?.windows) {
      setBusy(true)
      setMessage('Скачиваем и проверяем обновление…')
      bridge.postMessage('inlife:download-update:' + release.tag)
    }
  }

  return { webUpdate, release, message, busy, notes, setNotes, update,
    canInstall: webUpdate || !!(bridge && release?.windows) || !!(androidPort && release?.androidDigest),
    available: webUpdate || !!release,
    bannerVisible: webUpdate ? hidden !== 'web' : !!release && hidden !== release.tag,
    hideBanner: () => {
      if (webUpdate) {
        setHidden('web')
      } else if (release) {
        setHidden(release.tag)
        try { localStorage.setItem(hiddenReleaseKey, release.tag) } catch { }
      }
    },
  }
}

type Updates = ReturnType<typeof useAppUpdates>

export function UpdateAction({ updates }: { updates: Updates }) {
  if (updates.canInstall) return <button type="button" className="button primary small" disabled={updates.busy}
    onClick={() => void updates.update()}>{updates.busy ? 'Обновление…' : 'Обновить'}</button>
  if (!updates.release) return null
  return <a className="button primary small" href={updates.release.downloadUrl} target="_blank" rel="noopener noreferrer">
    {updates.release.androidDigest && androidVersion ? 'Скачать APK' : updates.release.windows ? 'Скачать для Windows' : 'Скачать исходники'}
  </a>
}

export function UpdateNotice({ updates }: { updates: Updates }) {
  if (!updates.bannerVisible) return null
  return <aside className="inlife-update" data-export-control>
    <ArrowDownToLine size={17} aria-hidden="true"/>
    <div role="status"><strong>{updates.webUpdate ? 'Доступно обновление' : 'InLife ' + updates.release?.version}</strong>
      {updates.message && <small>{updates.message}</small>}</div>
    {updates.release && <button className="button ghost small" type="button" onClick={() => updates.setNotes(updates.release)}>Что нового</button>}
    <UpdateAction updates={updates} />
    <button className="icon-button" type="button" aria-label="Скрыть уведомление об обновлении" onClick={updates.hideBanner}><X size={15}/></button>
  </aside>
}

export function UpdateNotes({ release, close }: { release: Release; close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => { dialog.current?.showModal() }, [])
  return <DismissibleDialog ref={dialog} className="cloud-dialog release-notes" aria-labelledby="release-title" onClose={close}>
    <div className="dialog-top">
      <h2 id="release-title">Что нового в InLife {release.version}</h2>
      <button className="icon-button" type="button" aria-label="Закрыть" onClick={() => dialog.current?.close()}><X size={20}/></button>
    </div>
    <p className="release-notes-body">{release.notes || 'В этом выпуске нет описания изменений.'}</p>
  </DismissibleDialog>
}
