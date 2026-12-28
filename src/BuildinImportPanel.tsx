import { DismissibleDialog } from './DismissibleDialog'
import { useEffect, useRef, useState } from 'react'
import { FolderInput, Link2, X } from 'lucide-react'
import { buildinSpaceId, canGroupBuildinArchive, mergeBuildinWorkspace, readBuildinArchive, uploadBuildinFiles, type BuildinArchive } from './buildinImport'
import { buildinPageFromLink, connectBuildin, hasDirectBuildin, isBuildinTemporaryFailure, directBuildinFileCount, readBuildinSelection, searchBuildinPages, saveDirectBuildinFiles, watchBuildinCooldown, type BuildinProgress, type BuildinSource } from './buildinDirect'
import { createSpace, listSpaces, readCloudSpace, saveCloudSpace, workspaceKey, type Space } from './spaces'
import { isLocalScope, readLocal, updateWorkspaceCache, uploadFile } from './storage'
import type { CachedWorkspace, Workspace } from './model'

const empty: Workspace = { schema: 1, pages: [], databases: [] }

export function BuildinImport({ scope, spaceId, ready, merge, open, onOpenChange, onBusyChange }: {
  scope: string
  spaceId: string
  ready: boolean
  merge: (archives: BuildinArchive[], repairDates: boolean) => Promise<'saved' | 'device'>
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
  const activeRead = useRef<AbortController | null>(null)
  const [readState, setReadState] = useState<'reading' | 'pausing'>()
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
  const [query, setQuery] = useState('')
  const [step, setStep] = useState<'source' | 'read' | 'destination' | 'done'>('source')
  const [roots, setRoots] = useState<Set<string>>(new Set())
  const [selected, setSelected] = useState<boolean[]>([])
  const [destination, setDestination] = useState(spaceId)
  const [spaces, setSpaces] = useState<Space[]>([])
  const [spacesError, setSpacesError] = useState('')
  const [repairDates, setRepairDates] = useState(false)
  const [keepDirectFiles, setKeepDirectFiles] = useState(true)
  const selectedDirectCount = inputs.reduce((count, item, i) => count + (selected[i] && !item.file ? directBuildinFileCount(item.archive) : 0), 0)
  const local = isLocalScope(scope)
  const separate = destination === 'separate'
  const canSeparate = inputs.every(({ archive }, index) => !selected[index] || canGroupBuildinArchive(archive))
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
    const saved = await saveCloudSpace(id, data, remote.revision, remote.storageRevision,
      { id: crypto.randomUUID(), baseline: remote.document })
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
    setQuery('')
    setSourceLink('')
    try {
      const selectedSpace = await connectBuildin()
      setSource(selectedSpace)
      setStep('read')
      setRoots(new Set(selectedSpace.roots.map(root => root.id)))
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Buildin недоступен.') }
    finally { setBusy(false); setMessage('') }
  }

  async function prepareDirect() {
    if (!source || !roots.size || activeRead.current) return
    const controller = new AbortController()
    activeRead.current = controller
    setReadState('reading')
    setBusy(true)
    setError('')
    setMessage('Читаем выбранные страницы…')
    try {
      setProgress({ label: 'Читаем выбранные страницы…' })
      const archive = await readBuildinSelection(source, roots, setProgress, controller.signal)
      setInputs(items => [...items, { archive, name: source.name }])
      setSelected(items => [...items, true])
      setSource(undefined)
      setStep('destination')
      setMessage(archive.warnings?.length ? 'Пространство прочитано с предупреждениями. Проверьте их перед сохранением.' : 'Пространство готово к импорту.')
    } catch (reason) {
      if (controller.signal.aborted) {
        setMessage('Чтение приостановлено. В течение 15 минут можно продолжить с тем же набором страниц, не скачивая их заново.')
        return
      }
      setMessage('')
      const detail = reason instanceof Error ? reason.message : 'Не удалось прочитать пространство.'
      setError(isBuildinTemporaryFailure(reason)
        ? detail + ' Если повторить импорт этих же страниц в течение 15 минут, уже прочитанное скачивать заново не нужно.'
        : detail)
    } finally {
      activeRead.current = null
      setReadState(undefined)
      setProgress(undefined)
      setBusy(false)
    }
  }

  async function importSelected() {
    const chosen = inputs.filter((_, index) => selected[index])
    if (!chosen.length || busy || separate && !canSeparate) return
    setBusy(true)
    setMessage('')
    setError('')
    let saved = 0
    let filesDone = 0
    let waitingForCloud = false
    let filesMissing = 0
    const readyArchives: BuildinArchive[] = []
    const total = chosen.reduce((count, item) => count + (item.file ? item.archive.attachments.length : keepDirectFiles ? directBuildinFileCount(item.archive) : 0), 0)
    const steps = total + (separate ? chosen.length : 1)
    setProgress({ label: 'Импортируем выбранное', done: 0, total: steps })
    try {
      const targets = separate ? await listSpaces(local) : []
      const sources = await Promise.all(chosen.map(async item => ({
        ...item, targetId: separate ? await buildinSpaceId(item.archive) : undefined,
      })))
      for (const { archive: incoming, file, name: sourceName, targetId: id } of sources) {
        let archive = incoming
        if (file) {
          setMessage('Проверяем вложения: ' + sourceName)
          await uploadBuildinFiles(scope, { archive, file },
            done => setProgress({ label: 'Сохраняем файлы · ' + sourceName, done: saved + filesDone + done, total: steps }))
          filesDone += archive.attachments.length
        } else if (keepDirectFiles && directBuildinFileCount(incoming)) {
          const result = await saveDirectBuildinFiles(incoming, scope, file => uploadFile(scope, file),
            done => setProgress({ label: 'Копируем файлы · ' + sourceName, done: saved + filesDone + done, total: steps }))
          filesDone += directBuildinFileCount(incoming)
          filesMissing += result.missed
          archive = result.archive
        }
        readyArchives.push(archive)
        if (!id) continue
        let mustMerge = targets.some(space => space.id === id)
        if (!mustMerge) {
          const workspace = mergeBuildinWorkspace(empty, archive, repairDates)
          const name = (archive.space?.name || sourceName.replace(/\.zip$/i, '')).trim().slice(0, 70) || 'Импорт Buildin'
          const { created, ...target } = await createSpace(local, name, { ownerId: scope, workspace }, id)
          targets.push(target)
          mustMerge = !created
        }
        if (mustMerge) {
          if (id === spaceId) waitingForCloud = (await merge([archive], repairDates)) === 'device' || waitingForCloud
          else await mergeInto(id, [archive])
        }
        saved++
        setProgress({ label: 'Сохраняем пространства', done: filesDone + saved, total: steps })
      }
      if (!separate) {
        if (destination === spaceId) waitingForCloud = (await merge(readyArchives, repairDates)) === 'device'
        else await mergeInto(destination, readyArchives)
      }
      setStep('done')
      const pages = chosen.reduce((count, item) => count + item.archive.pages.length, 0)
      setMessage('Импорт завершён. Проверено страниц: ' + pages + (separate ? '. Пространств обработано: ' + saved : '') + '.' +
        (waitingForCloud ? ' Сохранено на устройстве. Облако синхронизируется автоматически.' : '') +
        (filesMissing ? ' Не удалось скопировать вложений: ' + filesMissing + '. Оставлены ссылки на Buildin.' : ''))
    } catch (reason) {
      setError((saved ? 'Уже сохранено пространств: ' + saved + '. ' : '') +
        (reason && typeof reason === 'object' && 'message' in reason && typeof reason.message === 'string'
          ? reason.message : 'Импорт не завершился.'))
      setMessage('')
    } finally { setProgress(undefined); setBusy(false) }
  }

  const bar = busy && <div className="buildin-progress">
    <span role="status">{readState === 'pausing' ? 'Пауза после текущих запросов…' : progress?.label || message || 'Импорт Buildin'}
      {progress?.total ? ' · ' + progress.done + ' из ' + progress.total + (progress.discovering ? ' найденных' : '') : ''}</span>
    <progress aria-label="Прогресс импорта Buildin" max={!progress?.discovering && progress?.total || undefined}
      value={!progress?.discovering && progress?.total ? progress.done : undefined} />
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
      {step !== 'done' && <div className="buildin-step-progress"><span role="status">Шаг {step === 'source' ? 1 : step === 'read' ? 2 : 3} из 3</span><progress aria-label="Этап импорта" max={3} value={step === 'source' ? 1 : step === 'read' ? 2 : 3}/></div>}
      {step === 'source' && <section className="buildin-import-step" aria-labelledby="buildin-source-label">
      <h3 id="buildin-source-label">Источник</h3>
      {!hasDirectBuildin() && <p>Прямой импорт доступен в актуальном приложении InLife для Windows. Здесь можно загрузить подготовленный архив импорта.</p>}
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
              setStep('read')
              setMessage('Читаем архивы…')
              try {
                const failures: string[] = []
                let loaded = false
                for (const file of files) {
                  try {
                    const archive = await readBuildinArchive(file)
                    setInputs(items => [...items, { ...archive, name: file.name }])
                    setSelected(items => [...items, true])
                    loaded = true
                  } catch (reason) {
                    failures.push(file.name + ': ' + (reason instanceof Error ? reason.message : 'Не удалось прочитать архив.'))
                  }
                }
                setError(failures.join(' '))
                setStep(loaded ? 'destination' : 'source')
              } finally {
                setMessage('')
                setBusy(false)
              }
            }}/>
        </label>
      </div>
      {inputs.length > 0 && <button type="button" className="button ghost small" disabled={busy} onClick={() => setStep('destination')}>Назад к прочитанным страницам</button>}
      </section>}
      {step === 'read' && source && <section className="buildin-import-step" aria-label="Выбор страниц">
          <h3>{source.name}</h3>
          <p>Выберите страницы, которые нужно прочитать.</p>
          {source.searchIncomplete && <p role="status">Buildin вернул неполный список доступных страниц.</p>}
          {!source.roots.length && <p>Buildin не вернул страницы автоматически. Найдите страницу по её названию или вставьте ссылку. Доступ ко всему пространству не нужен.</p>}
          {!source.roots.length && <form onSubmit={async event => {
            event.preventDefault(); setError(''); setBusy(true)
            try {
              const found = await searchBuildinPages(query)
              setSource(current => current && ({ ...current, roots: found }))
              setRoots(new Set(found.map(item => item.id)))
              if (!found.length) setError('По этому названию доступных страниц не найдено.')
            } catch (reason) { setError(reason instanceof Error ? reason.message : 'Поиск недоступен.') }
            finally { setBusy(false) }
          }}>
            <label>Название страницы<input value={query} disabled={busy} onChange={event => setQuery(event.target.value)} required /></label>
            <button type="submit" className="button secondary small" disabled={busy || !query.trim()}>Найти страницу</button>
          </form>}
          <details open={!source.roots.length || undefined}>
            <summary>{source.roots.length ? 'Добавить страницу по ссылке' : 'Указать ссылку на страницу'}</summary>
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
          </details>
          <ul className="buildin-import-sources">
            {source.roots.map(root => <li key={root.id}><label>
              <input type="checkbox" checked={roots.has(root.id)} disabled={busy} onChange={event => {
                const next = new Set(roots)
                if (event.target.checked) next.add(root.id); else next.delete(root.id)
                setRoots(next)
              }} /><span>{root.name}{root.database && <small>База данных</small>}</span>
            </label></li>)}
          </ul>
          <button type="button" className="button primary small" disabled={busy || !roots.size} onClick={() => void prepareDirect()}>
            Прочитать выбранное
          </button>
        <button type="button" className="button ghost small" disabled={busy} onClick={() => { setSource(undefined); setStep('source'); setMessage(''); setError('') }}>Назад</button>
      </section>}
      {step === 'destination' && <>
      {!!inputs.length && <section className="buildin-import-step" aria-labelledby="buildin-selection-title">
        <h3 id="buildin-selection-title">Данные к переносу</h3>
        <ul className="buildin-import-sources">
          {inputs.map(({ name, archive }, index) => <li key={index}><label>
            <input type="checkbox" checked={selected[index]} disabled={busy}
              onChange={event => setSelected(selected.map((value, i) => i === index ? event.target.checked : value))} />
            <span>{archive.space?.name || name}<small>{archive.pages.length} стр. · баз: {archive.databases.length} · вложений: {archive.attachments.length + directBuildinFileCount(archive)}</small>
              {!!archive.warnings?.length && <small>{archive.warnings.join(' ')}</small>}</span>
          </label></li>)}
        </ul>
      </section>}
      <section className="buildin-import-step" aria-labelledby="buildin-destination-title">
        <h3 id="buildin-destination-title">Пространство InLife</h3>
        <select aria-label="Куда импортировать" aria-describedby={!canSeparate ? 'buildin-destination-note' : undefined} value={destination} disabled={busy}
          onChange={event => setDestination(event.target.value)}>
          <option value={spaceId}>{spaces.find(space => space.id === spaceId)?.name ?? 'Текущее пространство'}{spaces.some(space => space.id === spaceId) ? ' (текущее)' : ''}</option>
          {spaces.filter(space => space.id !== spaceId).map(space => <option key={space.id} value={space.id}>{space.name}</option>)}
          <option value="separate" disabled={!canSeparate}>Раздельно по пространствам Buildin</option>
        </select>
        {!canSeparate && <p id="buildin-destination-note">Для выбранных страниц Buildin нужно указать конкретное пространство InLife.</p>}
        {spacesError && <p role="status">{spacesError}</p>}
        {!!selectedDirectCount && <label className="buildin-import-option"><input type="checkbox" checked={keepDirectFiles} disabled={busy}
          onChange={event => setKeepDirectFiles(event.target.checked)} /> Копировать вложения (до 8 МБ каждое): {selectedDirectCount}</label>}
        <label className="buildin-import-option"><input type="checkbox" checked={repairDates} disabled={busy}
          onChange={event => setRepairDates(event.target.checked)} /> Восстановить пустые даты в ранее импортированных записях</label>
        <button type="button" className="button primary small" disabled={busy || !selected.some(Boolean) || separate && !canSeparate}
          onClick={() => void importSelected()}>Импортировать выбранное</button>
        <button type="button" className="button ghost small" disabled={busy} onClick={() => { setStep('source'); setMessage(''); setError('') }}>Добавить ещё источник</button>
      </section>
      </>}
      {step === 'done' && <div className="cloud-actions">
        <button type="button" className="button primary small" onClick={() => dialog?.close()}>Готово</button>
        <button type="button" className="button ghost small" onClick={() => {
          setInputs([]); setSelected([]); setSource(undefined); setStep('source'); setMessage(''); setError(''); setDestination(spaceId)
        }}>Новый импорт</button>
      </div>}
    </>}
    {bar}
    {readState && <button type="button" className="button ghost small" disabled={readState === 'pausing'} onClick={() => {
      setReadState('pausing')
      activeRead.current?.abort()
    }}>Приостановить чтение</button>}
    {busy && <button type="button" className="button ghost small" onClick={() => dialog?.close()}>Продолжить в фоне</button>}
    {!busy && message && <p role="status">{message}</p>}
    {error && <p role="alert" className="error-text">{error}</p>}
  </DismissibleDialog></>
}
