import { DismissibleDialog } from './DismissibleDialog'
import { useEffect, useRef, useState } from 'react'
import { X } from 'lucide-react'
import type { Database } from './model'

export function LinkDatabaseDialog({ databases, close, choose }: { databases: Database[]; close: () => void; choose: (database: Database) => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [query, setQuery] = useState('')
  useEffect(() => { dialog.current?.showModal() }, [])
  const matches = databases.filter(database => database.name.toLocaleLowerCase('ru').includes(query.trim().toLocaleLowerCase('ru')))
  return <DismissibleDialog ref={dialog} className="cloud-dialog" aria-label="Вставить существующую базу" onClose={close}>
    <div className="dialog-top">
      <h2>Вставить существующую базу</h2>
      <button className="icon-button" aria-label="Закрыть" onClick={() => dialog.current?.close()}><X size={20} /></button>
    </div>
    <label>Найти базу<input type="search" autoFocus value={query} onChange={event => setQuery(event.target.value)} /></label>
    <div className="link-database-list">
      {matches.map(database => <button key={database.id} type="button" className="view-menu-item"
        onClick={() => choose(database)}>{database.name || 'Без названия'}</button>)}
      {!matches.length && <p>Подходящих баз нет.</p>}
    </div>
  </DismissibleDialog>
}
