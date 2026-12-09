import { DismissibleDialog } from './DismissibleDialog'
import { useEffect, useState } from 'react'
import { FolderInput, Link2, X } from 'lucide-react'
import { buildinSpaceId, mergeBuildinWorkspace, readBuildinArchive, uploadBuildinFiles, type BuildinArchive } from './buildinImport'
import { buildinPageFromLink, connectBuildin, hasDirectBuildin, readBuildinSelection, watchBuildinCooldown, type BuildinProgress, type BuildinSource } from './buildinDirect'
import { createSpace, listSpaces, readCloudSpace, saveCloudSpace, workspaceKey, type Space } from './spaces'
import { isLocalScope, readLocal, updateWorkspaceCache } from './storage'
import type { CachedWorkspace, Workspace } from './model'

const empty: Workspace = { schema: 1, pages: [], databases: [] }

export function BuildinImport({ scope, spaceId, ready, merge, open, onOpenChange, onBusyChange }: {
  scope: string
  spaceId: string
  ready: boolean
  merge: (archives: BuildinArchive[], repairDates: boolean) => Promise<void>
  open: boolean
  onOpenChange: (open: boolean) => void
  onBusyChange: (busy: boolean) => void
}) {
  const [dialog, setDialog] = useState<HTMLDialogElement | null>(null)
  useEffect(() => {
    if (open && dialog && !dialog.open) dialog.showModal()
    if (!open && dialog?.open) dialog.close()
  }, [dialog, open])
  const [busy, setWorking] = useState(false)
  const [progress, setProgress] = useState<BuildinProgress>()
  const [cooldown, setCooldown] = useState(0)
  useEffect(() => {
    if (!busy) { setCooldown(0); return }
    let until = 0
    const tick = () => setCooldown(Math.max(0, Math.ceil((until - Date.now()) / 1000)))
    const disconnect = watchBuildinCooldown(next => { until = next; tick() })
    const timer = window.setInterval(tick, 1000)
    return () => { disconnect(); window.clearInterval(timer) }
  }, [busy])
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const [inputs, setInputs] = useState<{ archive: BuildinArchive; file?: File; name: string }[]>([])
  const [source, setSource] = useState<BuildinSource>()
  const [sourceLink, setSourceLink] = useState('')
  const [roots, setRoots] = useState<Set<string>>(new Set())
  const [selected, setSelected] = useState<boolean[]>([])
  const [destination, setDestination] = useState(spaceId)
  const [spaces, setSpaces] = useState<Space[]>([])
  const [spacesError, setSpacesError] = useState('')
  const [repairDates, setRepairDates] = useState(false)
  const local = isLocalScope(scope)
  const separate = destination === 'separate'
  useEffect(() => {
    if (!open || !ready) return
    let active = true
    setSpacesError('')
    void listSpaces(local).then(items => { if (active) setSpaces(items) }, () => {
      if (active) setSpacesError('Не удалось загрузить список пространств. Доступно текущее пространство.')
    })
    return () => { active = false }
  }, [open, ready, local])

  async function mergeInto(id: string, archives: BuildinArchive[]) {
    const combine = (base: Workspace) => archives.reduce((next, archive) => mergeBuildinWorkspace(next, archive, repairDates), base)
    const key = workspaceKey(scope, id)
    if (local) {
      await updateWorkspaceCache(key, current => {
        if (!current) throw new Error('Выбранное пространство больше недоступно.')
        const data = combine(current.data)
        return data === current.data ? current : { ...current, data }
      })
      return
    }
    const cached = await readLocal<CachedWorkspace>('workspaces', key)
    if (cached?.dirty) throw new Error('В выбранном пространстве есть несохранённые правки. Синхронизируйте его перед импортом.')
    const remote = await readCloudSpace(id)
    if (!remote) throw new Error('Выбранное пространство недоступно в облаке.')
    const data = combine(remote.document)
    if (data === remote.document) return
    const saved = await saveCloudSpace(id, data, remote.revision, remote.storageRevision)
    if (!saved) throw new Error('Пространство изменилось на другом устройстве. Повторите импорт.')
    await updateWorkspaceCache(key, current => current?.dirty || (current?.revision ?? -1) >= saved.revision
      ? current : { data, ...saved, dirty: false })
  }

  function setBusy(value: boolean) {
    setWorking(value)
    onBusyChange(value)
  }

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
      setProgress({ label: 'Читаем выбранные страницы…' })
      const archive = await readBuildinSelection(source, roots, setProgress)
      setInputs(items => [...items, { archive, name: source.name }])
      setSelected(items => [...items, true])
      setSource(undefined)
      setMessage(archive.warnings?.length ? 'Пространство прочитано с предупреждениями. Проверьте их перед сохранением.' : 'Пространство готово к импорту.')
    } catch (reason) {
      setMessage('')
      setError(reason instanceof Error ? reason.message : 'Не удалось прочитать пространство.')
    } finally { setProgress(undefined); setBusy(false) }
  }

  async function importSelected() {
    const chosen = inputs.filter((_, index) => selected[index])
    if (!chosen.length || busy) return
    setBusy(true)
    setMessage('')
    setError('')
    let saved = 0
    let filesDone = 0
    const total = chosen.reduce((count, item) => count + (item.file ? item.archive.attachments.length : 0), 0)
    const steps = total + (separate ? chosen.length : 1)
    setProgress({ label: 'Импортируем выбранное', done: 0, total: steps })
    try {
      const targets = separate ? await listSpaces(local) : []
      for (const { archive, file, name: sourceName } of chosen) {
        if (file) {
          setMessage('Проверяем вложения: ' + sourceName)
          await uploadBuildinFiles(scope, { archive, file },
            done => setProgress({ label: 'Сохраняем файлы · ' + sourceName, done: saved + filesDone + done, total: steps }))
          filesDone += archive.attachments.length
        }
        if (!separate) continue
        const id = await buildinSpaceId(archive)
        const existing = targets.some(space => space.id === id)
        if (!existing) {
          const workspace = mergeBuildinWorkspace(empty, archive, repairDates)
          const name = (archive.space?.name || sourceName.replace(/\.zip$/i, '')).trim().slice(0, 70) || 'Импорт Buildin'
          targets.push(await createSpace(local, name, { ownerId: scope, workspace }, id))
        } else if (id === spaceId) await merge([archive], repairDates)
        else await mergeInto(id, [archive])
        saved++
        setProgress({ label: 'Сохраняем пространства', done: filesDone + saved, total: steps })
      }
      if (!separate) {
        const archives = chosen.map(item => item.archive)
        if (destination === spaceId) await merge(archives, repairDates)
        else await mergeInto(destination, archives)
      }
      const pages = chosen.reduce((count, item) => count + item.archive.pages.length, 0)
      setMessage('Импорт завершён. Проверено страниц: ' + pages + (separate ? '. Пространств обработано: ' + saved : '') + '.')
    } catch (reason) {
      setError((saved ? 'Уже сохранено пространств: ' + saved + '. ' : '') +
        (reason instanceof Error ? reason.message : 'Импорт не завершился.'))
      setMessage('')
    } finally { setProgress(undefined); setBusy(false) }
  }

  const bar = busy && <div className="buildin-progress">
    <span role="status">{progress?.label || message || 'Импорт Buildin'}
      {progress?.total ? ' · ' + progress.done + ' из ' + progress.total + (progress.discovering ? ' найденных' : '') : ''}</span>
    <progress aria-label="Прогресс импорта Buildin" max={progress?.total || undefined}
      value={progress?.total ? progress.done : undefined} />
    {cooldown > 0 && <small>Лимит Buildin. Продолжим автоматически через {cooldown} сек.</small>}
  </div>
  return <>
    {!open && (busy || message || error) && <aside className="inlife-update" data-export-control>
      {bar || <div role={error ? 'alert' : 'status'}>{error || message}</div>}
      <button className="button ghost small" type="button" onClick={() => onOpenChange(true)}>Открыть импорт</button>
      {!busy && <button className="icon-button" aria-label="Скрыть результат импорта" type="button" onClick={() => {
        setMessage(''); setError('')
      }}><X size={15}/></button>}
    </aside>}
    <DismissibleDialog ref={setDialog} className="cloud-dialog buildin-import" aria-labelledby="buildin-import-title"
    onClose={() => onOpenChange(false)}>
    <div className="dialog-top">
      <h2 id="buildin-import-title">Импорт Buildin</h2>
      <button type="button" className="icon-button" aria-label={busy ? 'Свернуть импорт' : 'Закрыть'} onClick={() => dialog?.close()}>
        <X size={20} aria-hidden="true" />
      </button>
    </div>
    {!ready ? <p role="status">Открываем пространство…</p> : <>
      <section className="buildin-import-step" aria-labelledby="buildin-source-label">
      <h3 id="buildin-source-label">Источник</h3>
      <div className="buildin-source-actions">
        {hasDirectBuildin() && <button type="button" className="button secondary small" disabled={busy} onClick={() => void connect()}>
          <Link2 size={16}/> Подключить Buildin
        </button>}
        <label className="button secondary small buildin-upload">
          <FolderInput size={16}/> Выбрать ZIP
          <input type="file" aria-label="Выбрать архивы Buildin ZIP" accept=".zip,application/zip" disabled={busy} multiple
            onChange={async event => {
              const files = Array.from(event.currentTarget.files ?? [])
              event.currentTarget.value = ''
              setError('')
              if (!files.length) return
              setBusy(true)
              setMessage('Читаем архивы…')
              try {
                for (const file of files) {
                  const archive = await readBuildinArchive(file)
                  setInputs(items => [...items, { ...archive, name: file.name }])
                  setSelected(items => [...items, true])
                }
              } catch (reason) {
                setError(reason instanceof Error ? reason.message : 'Не удалось прочитать архив.')
              } finally {
                setMessage('')
                setBusy(false)
              }
            }}/>
        </label>
      </div>
        {source && <>
          <h3>{source.name}</h3>
          {!source.roots.length && <p>Если в Buildin вы выдали доступ отдельным страницам, добавьте их по ссылкам.</p>}
          <form onSubmit={async event => {
            event.preventDefault(); setError(''); setBusy(true)
            try {
              const root = await buildinPageFromLink(sourceLink)
              setSource(current => current && ({ ...current, roots: [...current.roots.filter(item => item.id !== root.id), root] }))
              setRoots(current => new Set([...current, root.id])); setSourceLink('')
            } catch (reason) { setError(reason instanceof Error ? reason.message : 'Не удалось прочитать страницу Buildin.') }
            finally { setBusy(false) }
          }}>
            <label>Ссылка на страницу или базу Buildin<input value={sourceLink} disabled={busy} onChange={event => setSourceLink(event.target.value)} required /></label>
            <button type="submit" className="button secondary small" disabled={busy || !sourceLink.trim()}>Добавить страницу</button>
          </form>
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
      </section>
      {!!inputs.length && <section className="buildin-import-step" aria-labelledby="buildin-selection-title">
        <h3 id="buildin-selection-title">Данные к переносу</h3>
        <ul className="buildin-import-sources">
          {inputs.map(({ name, archive }, index) => <li key={index}><label>
            <input type="checkbox" checked={selected[index]} disabled={busy}
              onChange={event => setSelected(selected.map((value, i) => i === index ? event.target.checked : value))} />
            <span>{archive.space?.name || name}<small>{archive.pages.length} стр. · {archive.databases.length} баз · {archive.attachments.length} вложений</small>
              {!!archive.warnings?.length && <small>{archive.warnings.join(' ')}</small>}</span>
          </label></li>)}
        </ul>
      </section>}
      <section className="buildin-import-step" aria-labelledby="buildin-destination-title">
        <h3 id="buildin-destination-title">Пространство InLife</h3>
        <select aria-label="Куда импортировать" value={destination} disabled={busy}
          onChange={event => setDestination(event.target.value)}>
          <option value={spaceId}>{spaces.find(space => space.id === spaceId)?.name ?? 'Текущее пространство'}{spaces.some(space => space.id === spaceId) ? ' (текущее)' : ''}</option>
          {spaces.filter(space => space.id !== spaceId).map(space => <option key={space.id} value={space.id}>{space.name}</option>)}
          <option value="separate">Раздельно по пространствам Buildin</option>
        </select>
        {spacesError && <p role="status">{spacesError}</p>}
        <label className="buildin-import-option"><input type="checkbox" checked={repairDates} disabled={busy}
          onChange={event => setRepairDates(event.target.checked)} /> Восстановить пустые даты в ранее импортированных записях</label>
        <button type="button" className="button primary small" disabled={busy || !selected.some(Boolean)}
          onClick={() => void importSelected()}>Импортировать выбранное</button>
      </section>
    </>}
    {bar}
    {busy && <button type="button" className="button ghost small" onClick={() => dialog?.close()}>Продолжить в фоне</button>}
    {!busy && message && <p role="status">{message}</p>}
    {error && <p role="alert" className="error-text">{error}</p>}
  </DismissibleDialog></>
}
