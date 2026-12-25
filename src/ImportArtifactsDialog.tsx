import { useEffect, useRef, useState } from 'react'
import { X, ScanText, Download } from 'lucide-react'
import { DismissibleDialog } from './DismissibleDialog'
import { scanImportArtifacts, cleanImportArtifacts, type Artifact } from './importArtifacts'
import { isLocalScope, readLocal, readPendingSyncSpaces, updateWorkspaceValue } from './storage'
import { listSpaces, readCloudSpace, workspaceKey, type Space } from './spaces'
import { sameJson } from './workspacePatch'
import { readSyncQueue } from './syncQueue'
import type { CachedWorkspace, Workspace } from './model'

type Result = Space & { artifacts?: Artifact[]; unavailable?: boolean }
type Backup = { at: string; data: Workspace }
const short = (text: string) => text.length > 48 ? text.slice(0, 48) + '…' : text
const kindLabel = { copy: 'Метка копии Buildin', mixed: 'Возможный след импорта', text: 'Иностранный текст (не изменяется)', title: 'Возможная метка копии — проверьте это название отдельно' }

export function ImportArtifactsDialog({ scope, spaceId, current, repair, openSpace, close, download }: {
  scope: string; spaceId: string; current: () => Workspace | undefined
  repair: (expected: Workspace, updated: Workspace) => Promise<void>
  openSpace: (id: string) => void; close: () => void; download: (value: Workspace, name: string) => void
}) {
  const local = isLocalScope(scope)
  const backupKey = 'import-artifacts-backup:' + workspaceKey(scope, spaceId)
  const dialog = useRef<HTMLDialogElement>(null)
  const [results, setResults] = useState<Result[]>([])
  const [expected, setExpected] = useState<Workspace>()
  const [chosen, setChosen] = useState<Set<string>>(new Set())
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')
  const [backups, setBackups] = useState<Backup[]>([])
  useEffect(() => { dialog.current?.showModal(); void readLocal<Backup[]>('workspaces', backupKey).then(value => setBackups(value ?? [])).catch(() => undefined) }, [backupKey])

  async function scan() {
    setBusy(true); setError(''); setNotice(''); setResults([]); setExpected(undefined); setChosen(new Set())
    try {
      const spaces = await listSpaces(local)
      const pending = new Set(local ? [] : await readPendingSyncSpaces(scope))
      if (!local) for (const id of readSyncQueue(localStorage, scope)) pending.add(id)
      for (const space of spaces) {
        try {
          let document: Workspace | undefined
          if (space.id === spaceId) {
            document = current()
            setExpected(document)
          } else {
            const cached = await readLocal<CachedWorkspace>('workspaces', workspaceKey(scope, space.id))
            if (local) document = cached?.data
            else if (!cached?.dirty && !pending.has(space.id)) document = (await readCloudSpace(space.id))?.document
          }
          setResults(items => [...items, {...space, artifacts: document ? scanImportArtifacts(document) : undefined, unavailable: !document}])
        } catch { setResults(items => [...items, {...space, unavailable: true}]) }
      }
    } catch { setError('Не удалось получить список пространств. Проверьте подключение.') }
    finally { setBusy(false) }
  }

  async function apply() {
    if (!expected || !chosen.size || busy) return
    setBusy(true); setError(''); setNotice('')
    try {
      const next = cleanImportArtifacts(expected, chosen)
      if (next === expected || !sameJson(current(), expected)) throw new Error('Данные изменились. Повторите поиск.')
      const original = {at: new Date().toISOString(), data: expected}
      await updateWorkspaceValue<Backup[]>(backupKey, previous => [...previous ?? [], original])
      setBackups(await readLocal<Backup[]>('workspaces', backupKey) ?? [original])
      await repair(expected, next)
      setExpected(undefined); setChosen(new Set())
      const updated = current()
      setResults(items => items.map(item => item.id === spaceId ? {...item, artifacts: updated ? scanImportArtifacts(updated) : undefined} : item))
      setNotice('Очистка сохранена. Другие пространства можно открыть и обработать отдельно.')
    } catch (reason) { setExpected(undefined); setChosen(new Set()); setError(reason instanceof Error ? reason.message : 'Не удалось сохранить очистку. Проверьте синхронизацию.') }
    finally { setBusy(false) }
  }

  const active = results.find(item => item.id === spaceId)
  const total = results.reduce((sum,item) => sum + (item.artifacts?.reduce((count, artifact) => count + artifact.count, 0) ?? 0), 0)
  return <DismissibleDialog className="cloud-dialog page-export-dialog" aria-label="Очистить следы импорта" ref={dialog}
    onCancel={event => {event.preventDefault(); if (!busy) close()}}>
    <div className="dialog-top"><h2>Очистить следы импорта</h2><button className="icon-button" disabled={busy} aria-label="Закрыть" onClick={close}><X size={17}/></button></div>
    <p>Проверяем названия и обычный текст страниц. Китайские и смешанные названия не меняются при очистке текста. Возможную метку копии в конкретном названии можно удалить только после отдельного выбора. Ссылки, формулы, код, вложения, ячейки и история не изменяются.</p>
    <button className="button secondary small" disabled={busy} onClick={() => void scan()}><ScanText size={15}/> {busy ? 'Выполняется…' : 'Проверить все пространства'}</button>
    {!!results.length && <div className="import-artifact-results">
      <p>Найдено в проверенных пространствах: {total}</p>
      {results.map(item => <div key={item.id} className="import-artifact-space">
        <strong>{item.name}{item.id === spaceId ? ' (текущее)' : ''}</strong>
        <span>{item.unavailable ? 'Недоступно или есть несохранённые правки' : (item.artifacts?.reduce((sum, a) => sum + a.count, 0) ?? 0) + ' совпадений'}</span>
        {item.id !== spaceId && <button className="button secondary small" disabled={busy} onClick={() => openSpace(item.id)}>Открыть</button>}
        {item.id !== spaceId && !!item.artifacts?.length && <details><summary>Найденные символы</summary><ul>{item.artifacts.map(artifact =>
          <li key={artifact.key}>{short(artifact.text)} · {artifact.count} — {kindLabel[artifact.kind]}{artifact.sample && <small> «{artifact.sample}»</small>}</li>)}</ul></details>}
      </div>)}
      {!!active?.artifacts?.length && <fieldset className="import-artifact-list" disabled={busy || !expected}>
        <legend>Выберите подтверждённые следы в текущем пространстве</legend>
        {active.artifacts.map(item => <label key={item.key}>
          <input type="checkbox" checked={chosen.has(item.key)} disabled={item.kind === 'text'} onChange={event => setChosen(previous => {
            const next = new Set(previous); if (event.target.checked) next.add(item.key); else next.delete(item.key); return next
          })}/><span><strong>{short(item.text)}</strong> · {item.count}<small>{kindLabel[item.kind]}</small>{item.sample && <small>«{item.sample}»</small>}</span>
        </label>)}
      </fieldset>}
      {expected && <button className="button primary small" disabled={busy || !chosen.size} onClick={() => void apply()}>Удалить выбранные следы</button>}
    </div>}
    {!!backups.length && <details className="import-artifact-backups"><summary>Резервные копии до очистки ({backups.length})</summary>
      {[...backups].reverse().map(backup => <button key={backup.at} className="button secondary small" disabled={busy}
        onClick={() => download(backup.data, 'InLife-до-очистки-' + backup.at.replace(/[:.]/g,'-') + '.json')}><Download size={15}/> {new Date(backup.at).toLocaleString('ru-RU')}</button>)}</details>}
    {error && <p className="error-text" role="alert">{error}</p>}
    {notice && <p role="status">{notice}</p>}
  </DismissibleDialog>
}
