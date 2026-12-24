import { useEffect, useState, type ReactNode } from 'react'
import { Home, Minus, RotateCw, Square, Copy, X } from 'lucide-react'
import { PageNavigation } from './PageNavigationButtons'

type WindowBridge = { postMessage: (value: string) => void; addEventListener: (name: 'message', handler: (event: MessageEvent) => void) => void; removeEventListener: (name: 'message', handler: (event: MessageEvent) => void) => void }
const host = window as Window & { inlifeWindowChrome?: boolean; chrome?: { webview?: WindowBridge } }
export const nativeTitleBar = host.inlifeWindowChrome === true && !!host.chrome?.webview

export function NativeTitleBar({ tabs, home }: { tabs: ReactNode; home?: () => void }) {
  const [maximized, setMaximized] = useState(true)
  const bridge = host.chrome?.webview
  const send = (command: string) => bridge?.postMessage('inlife:window:' + command)
  useEffect(() => {
    const receive = (event: MessageEvent) => {
      if (event.data === 'inlife:window:state:maximized') setMaximized(true)
      if (event.data === 'inlife:window:state:normal') setMaximized(false)
    }
    bridge?.addEventListener('message', receive)
    bridge?.postMessage('inlife:window:ready')
    return () => {
      bridge?.removeEventListener('message', receive)
      bridge?.postMessage('inlife:window:unready')
    }
  }, [bridge])
  return <header className="native-titlebar" aria-label="Верхняя панель окна" data-export-control>
    <div className="native-navigation">
      <PageNavigation/>
      <button type="button" className="icon-button" disabled={!home} onClick={home} aria-label="Домой" title="Домой"><Home size={16}/></button>
      <button type="button" className="icon-button" onClick={() => location.reload()} aria-label="Обновить" title="Обновить"><RotateCw size={16}/></button>
    </div>
    {tabs}
    <div className="native-window-controls" role="group" aria-label="Управление окном">
      <button type="button" onClick={() => send('minimize')} aria-label="Свернуть" title="Свернуть"><Minus size={16}/></button>
      <button type="button" onClick={() => send('maximize')} aria-label={maximized ? 'Восстановить' : 'Развернуть'} title={maximized ? 'Восстановить' : 'Развернуть'}>{maximized ? <Copy size={14}/> : <Square size={13}/>}</button>
      <button type="button" className="native-window-close" onClick={() => send('close')} aria-label="Закрыть" title="Закрыть"><X size={16}/></button>
    </div>
  </header>
}
