import { Component, useEffect, useState, type ReactNode } from 'react'
import { ArrowDownToLine, RotateCw, X } from 'lucide-react'
import { fetchNewRelease } from './releaseUpdates'

export function Startup({ compact = false }: { compact?: boolean }) {
  return <div className={'inlife-startup' + (compact ? ' startup-compact' : '')} role="status">
    <img src="/inlife-mark.svg" width="56" height="56" alt="" />
    <strong>InLife</strong>
    <span>Открываем пространство…</span>
  </div>
}

export class WorkspaceBoundary extends Component<{ children: ReactNode; page?: boolean; leave?: () => void }, { failed: boolean }> {
  state = { failed: false }
  static getDerivedStateFromError() { return { failed: true } }
  render() {
    if (!this.state.failed) return this.props.children
    return <section className="workspace-recovery" role="alert">
      <h2>{this.props.page ? 'Страница не открылась' : 'InLife не загрузился'}</h2>
      <button className="button primary small" type="button" onClick={() => this.setState({ failed: false })}>
        <RotateCw size={15}/> Повторить
      </button>
      {this.props.leave && <button className="button ghost small" type="button" onClick={() => {
        this.props.leave?.()
        this.setState({ failed: false })
      }}>Вернуться к страницам</button>}
    </section>
  }
}

export function UpdateNotice({ beforeReload }: { beforeReload: () => Promise<boolean> }) {
  const [available, setAvailable] = useState(false)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  const [release, setRelease] = useState<Awaited<ReturnType<typeof fetchNewRelease>>>(null)
  useEffect(() => {
    const controller = new AbortController()
    const check = () => {
      if (document.hidden || !navigator.onLine) return
      void fetchNewRelease(controller.signal).then(result => {
        if (controller.signal.aborted || !result) return
        if (localStorage.getItem('inlife-dismissed-release') !== result.tag) setRelease(result)
      }).catch(() => {})
    }
    const first = window.setTimeout(check, 5000)
    const timer = window.setInterval(check, 3_600_000)
    window.addEventListener('online', check)
    return () => {
      controller.abort()
      window.clearTimeout(first)
      window.clearInterval(timer)
      window.removeEventListener('online', check)
    }
  }, [])
  useEffect(() => {
    const loaded = document.querySelector<HTMLScriptElement>('script[type="module"][src^="/assets/index-"]')?.getAttribute('src')
    if (!loaded) return
    const controller = new AbortController()
    let pending = false
    const check = async () => {
      if (pending || document.hidden || !navigator.onLine) return
      pending = true
      try {
        const response = await fetch('/index.html', { cache: 'no-store', signal: controller.signal })
        if (!response.ok) return
        const remote = (await response.text()).match(/src="(\/assets\/index-[\w-]+\.js)"/)?.[1]
        if (remote && remote !== loaded) setAvailable(true)
      } catch { }
      finally { pending = false }
    }
    const timer = window.setInterval(check, 120_000)
    const native = () => setAvailable(true)
    document.addEventListener('visibilitychange', check)
    window.addEventListener('inlife-update', native)
    document.documentElement.dataset.inlifeUpdateUi = 'true'
    return () => {
      controller.abort()
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', check)
      window.removeEventListener('inlife-update', native)
      delete document.documentElement.dataset.inlifeUpdateUi
    }
  }, [])
  if (!available) return release && <aside className="inlife-update" role="status" data-export-control>
    <span className="update-mark"><ArrowDownToLine size={17}/></span>
    <div><strong>InLife {release.version}</strong><small>Новый релиз на GitHub</small></div>
    <a className="button ghost small" href={release.releaseUrl} target="_blank" rel="noopener noreferrer">Что нового</a>
    <a className="button primary small" href={release.downloadUrl} target="_blank" rel="noopener noreferrer">{release.windows ? 'Скачать для Windows' : 'Скачать исходники'}</a>
    <button className="icon-button" type="button" aria-label="Пропустить эту версию" onClick={() => {
      try { localStorage.setItem('inlife-dismissed-release', release.tag) } catch { }
      setRelease(null)
    }}><X size={15}/></button>
  </aside>
  return <aside className="inlife-update" role="status" data-export-control>
    <span className="update-mark"><ArrowDownToLine size={17}/></span>
    <div><strong>Доступно обновление</strong>{failed && <small>Правки ещё сохраняются. Повтори попытку через несколько секунд.</small>}</div>
    <button className="button primary small" type="button" disabled={busy} onClick={async () => {
      setBusy(true)
      setFailed(false)
      try {
        if (await beforeReload()) location.reload()
        else setFailed(true)
      } catch { setFailed(true) }
      finally { setBusy(false) }
    }}>{busy ? 'Сохраняем…' : 'Сохранить и обновить'}</button>
    <button className="icon-button" type="button" aria-label="Скрыть обновление" onClick={() => setAvailable(false)}><X size={15}/></button>
  </aside>
}
