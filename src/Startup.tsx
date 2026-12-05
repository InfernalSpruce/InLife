import { Component, type ReactNode } from 'react'
import { RotateCw } from 'lucide-react'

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
