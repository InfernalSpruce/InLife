import { useSyncExternalStore } from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { pageHistoryOffset } from './pageNavigation'

function subscribe(update: () => void) {
  window.navigation?.addEventListener('currententrychange', update)
  return () => window.navigation?.removeEventListener('currententrychange', update)
}

function offset(step: -1 | 1) {
  const navigation = window.navigation
  return navigation ? pageHistoryOffset(navigation.entries(), navigation.currentEntry?.index ?? -1, step) : 0
}

const readBack = () => offset(-1)
const readForward = () => offset(1)

export function PageNavigation() {
  const back = useSyncExternalStore(subscribe, readBack)
  const forward = useSyncExternalStore(subscribe, readForward)
  if (!window.navigation) return null
  return <div className="page-history-arrows" role="group" aria-label="История переходов">
    <button type="button" className="icon-button" disabled={!back} title="Назад" aria-label="Предыдущая страница"
      onClick={() => { if (back) history.go(back) }}><ChevronLeft size={17} aria-hidden="true" /></button>
    <button type="button" className="icon-button" disabled={!forward} title="Вперёд" aria-label="Следующая страница"
      onClick={() => { if (forward) history.go(forward) }}><ChevronRight size={17} aria-hidden="true" /></button>
  </div>
}
