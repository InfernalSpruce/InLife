import { useEffect, useState } from 'react'
import { X } from 'lucide-react'
import { buildinSpaceId, mergeBuildinWorkspace, readBuildinArchive, uploadBuildinFiles, type BuildinArchive } from './buildinImport'
import { connectBuildin, hasDirectBuildin, readBuildinSelection, type BuildinSource } from './buildinDirect'
import { createSpace, listSpaces, readCloudSpace, saveCloudSpace, workspaceKey } from './spaces'
import { isLocalScope, readLocal, writeLocal } from './storage'
import type { CachedWorkspace, Workspace } from './model'

const empty: Workspace = { schema: 1, pages: [], databases: [] }

export function BuildinImport({ scope, ready, merge, close }: {
  scope: string
  ready: boolean
  merge: (archives: BuildinArchive[], repairDates: boolean) => Promise<void>
  close: () => void
}) {
  const [dialog, setDialog] = useState<HTMLDialogElement | null>(null)
  useEffect(() => { if (dialog && !dialog.open) dialog.showModal() }, [dialog])
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const [inputs, setInputs] = useState<{ archive: BuildinArchive; file?: File; name: string }[]>([])
  const [source, setSource] = useState<BuildinSource>()
  const [roots, setRoots] = useState<Set<string>>(new Set())
  const [selected, setSelected] = useState<boolean[]>([])
  const [separate, setSeparate] = useState(false)
  const [repairDates, setRepairDates] = useState(false)
  const local = isLocalScope(scope)

  async function connect() {
    setBusy(true)
    setError('')
    setMessage('Завершите вход в Buildin в открывшемся браузере.')
    setSource(undefined)
    try {
      const selectedSpace = await connectBuildin()
      setSource(selectedSpace)
      setRoots(new Set(selectedSpace.roots.map(root => root.id)))
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Buildin недоступен.') }
    finally { setBusy(false); setMessage('') }
  }

  async function prepareDirect() {
    if (!source || !roots.size) return
    setBusy(true)
    setError('')
    setMessage('Читаем выбранные страницы…')
    try {
      const archive = await readBuildinSelection(source, roots, setMessage)
      setInputs(items => [...items, { archive, name: source.name }])
      setSelected(items => [...items, true])
      setSource(undefined)
      setMessage('Пространство готово к импорту.')
    } catch (reason) {
      setMessage('')
      setError(reason instanceof Error ? reason.message : 'Не удалось прочитать пространство.')
    } finally { setBusy(false) }
  }

  async function importSelected() {
    const chosen = inputs.filter((_, index) => selected[index])
    if (!chosen.length || busy) return
    setBusy(true)
    setMessage('')
    setError('')
    let saved = 0
    try {
      const spaces = separate ? await listSpaces(local) : []
      for (const { archive, file, name: sourceName } of chosen) {
        if (file) {
          setMessage('Проверяем вложения: ' + sourceName)
          await uploadBuildinFiles(scope, { archive, file },
            (done, total) => setMessage(sourceName + ' · вложения ' + done + ' из ' + total))
        }
        if (!separate) continue
        const id = await buildinSpaceId(archive)
        const existing = spaces.some(space => space.id === id)
        if (!existing) {
          const workspace = mergeBuildinWorkspace(empty, archive, repairDates)
          const name = (archive.space?.name || sourceName.replace(/\.zip$/i, '')).trim().slice(0, 70) || 'Импорт Buildin'
          spaces.push(await createSpace(local, name, { ownerId: scope, workspace }, id))
        } else if (local) {
          const key = workspaceKey(scope, id)
          const current = await readLocal<CachedWorkspace>('workspaces', key)
          if (current) {
            const data = mergeBuildinWorkspace(current.data, archive, repairDates)
            if (data !== current.data) await writeLocal('workspaces', key, { ...current, data })
          }
        } else {
          const current = await readCloudSpace(id)
          if (!current) throw new Error('В облаке не найдено пространство для повторного импорта.')
          const data = mergeBuildinWorkspace(current.document, archive, repairDates)
          if (data !== current.document && !await saveCloudSpace(id, data, current.revision)) {
            throw new Error('Пространство изменилось на другом устройстве. Повторите импорт.')
          }
        }
        saved++
      }
      if (!separate) await merge(chosen.map(item => item.archive), repairDates)
      const total = chosen.reduce((count, item) => count + item.archive.pages.length, 0)
      setMessage('Импорт завершён. Проверено страниц: ' + total + (separate ? '. Пространств обработано: ' + saved : '') + '.')
    } catch (reason) {
      setError((saved ? 'Уже сохранено пространств: ' + saved + '. ' : '') +
        (reason instanceof Error ? reason.message : 'Импорт не завершился.'))
      setMessage('')
    } finally { setBusy(false) }
  }

  return <dialog ref={setDialog} className="cloud-dialog buildin-import" aria-labelledby="buildin-import-title"
    onClose={close} onCancel={event => { if (busy) event.preventDefault() }}>
    <div className="dialog-top">
      <h2 id="buildin-import-title">Импорт Buildin</h2>
      <button type="button" className="icon-button" disabled={busy} aria-label="Закрыть" onClick={() => dialog?.close()}>
        <X size={20} aria-hidden="true" />
      </button>
    </div>
    {!ready ? <p role="status">Открываем пространство…</p> : <>
      {hasDirectBuildin() && <>
        <button type="button" className="button secondary small" disabled={busy} onClick={() => void connect()}>
          Подключить пространство Buildin
        </button>
        {source && <>
          <h3>{source.name}</h3>
          <ul className="buildin-import-sources">
            {source.roots.map(root => <li key={root.id}><label>
              <input type="checkbox" checked={roots.has(root.id)} disabled={busy} onChange={event => {
                const next = new Set(roots)
                if (event.target.checked) next.add(root.id); else next.delete(root.id)
                setRoots(next)
              }} /><span>{root.name}{root.database && <small>База данных</small>}</span>
            </label></li>)}
          </ul>
          <button type="button" className="button secondary small" disabled={busy || !roots.size} onClick={() => void prepareDirect()}>
            Прочитать выбранное
          </button>
        </>}
      </>}
      <label>Архивы пространств Buildin<input type="file" accept=".zip,application/zip" disabled={busy} multiple
        onChange={async event => {
          const files = Array.from(event.currentTarget.files ?? [])
          setError('')
          if (!files.length) return
          setBusy(true)
          setMessage('Читаем архивы…')
          try {
            const archives: { archive: BuildinArchive; file: File; name: string }[] = []
            for (const file of files) archives.push({ ...await readBuildinArchive(file), name: file.name })
            setInputs(items => [...items, ...archives])
            setSelected(items => [...items, ...archives.map(() => true)])
          } catch (reason) {
            setError(reason instanceof Error ? reason.message : 'Не удалось прочитать архив.')
          } finally {
            setMessage('')
            setBusy(false)
          }
        }} /></label>
      {!!inputs.length && <>
        <ul className="buildin-import-sources">
          {inputs.map(({ name, archive }, index) => <li key={index}><label>
            <input type="checkbox" checked={selected[index]} disabled={busy}
              onChange={event => setSelected(selected.map((value, i) => i === index ? event.target.checked : value))} />
            <span>{archive.space?.name || name}<small>{archive.pages.length} стр. · {archive.databases.length} баз · {archive.attachments.length} вложений</small>
              {!!archive.warnings?.length && <small>{archive.warnings.join(' ')}</small>}</span>
          </label></li>)}
        </ul>
        <label>Куда импортировать<select value={separate ? 'separate' : 'current'} disabled={busy}
          onChange={event => setSeparate(event.target.value === 'separate')}>
          <option value="current">В текущее пространство</option><option value="separate">Каждый архив в своё пространство</option>
        </select></label>
        <label className="buildin-import-option"><input type="checkbox" checked={repairDates} disabled={busy}
          onChange={event => setRepairDates(event.target.checked)} /> Восстановить пустые даты в ранее импортированных записях</label>
        <button type="button" className="button primary small" disabled={busy || !selected.some(Boolean)}
          onClick={() => void importSelected()}>Импортировать выбранное</button>
      </>}
    </>}
    {message && <p role="status">{message}</p>}
    {error && <p role="alert" className="error-text">{error}</p>}
  </dialog>
}
