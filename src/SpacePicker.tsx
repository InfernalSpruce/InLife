import { DismissibleDialog } from './DismissibleDialog'
import { useEffect, useRef, useState } from 'react'
import { Check, ChevronsUpDown, Pencil, Plus, X } from 'lucide-react'
import { LOCAL_GUIDE } from './localGuide'
import { transferLocalFiles } from './useWorkspace'
import type { CachedWorkspace, Workspace } from './model'
import { createSpace, DEFAULT_SPACE_NAME, listSpaces, MAIN_SPACE, renameSpace, type Space } from './spaces'
import { readLocal, updateWorkspaceValue, writeLocal } from './storage'
import { IconPicker, itemIcon } from './IconPicker'
import { MediaScope } from './PageMedia'

function SpaceAvatar({ value, size = 25 }: { value?: string; size?: number | string }) {
  if (!value) return <img src="/inlife-mark.svg" width={size} height={size} alt="" draggable={false}/>
  const Icon = itemIcon(value, 'home')
  return <Icon size={size} aria-hidden="true"/>
}

const spaceLists = new Map<string, { expires: number; request: Promise<Space[]> }>()

function refreshSpaceList(scope: string) {
  const cached = spaceLists.get(scope)
  if (cached && cached.expires > Date.now()) return cached.request
  const entry = { expires: Infinity, request: listSpaces(false).then(items => {
    entry.expires = Date.now() + 60_000
    return items
  }, error => {
    entry.expires = Date.now() + 15_000
    throw error
  }) }
  spaceLists.set(scope, entry)
  return entry.request
}

function rememberSpaceList(scope: string, items: Space[]) {
  spaceLists.set(scope, { expires: Date.now() + 60_000, request: Promise.resolve(items) })
}


export function SpacePicker({ local, scope, activeId, ready, switching, switchError, open, setOpen, choose }: {
  local: boolean
  scope: string
  activeId: string
  ready: boolean
  switching: boolean
  switchError: string
  open: boolean
  setOpen: (open: boolean) => void
  choose: (id: string) => Promise<void>
}) {
  const [spaces, setSpaces] = useState<Space[]>([{ id: MAIN_SPACE, name: DEFAULT_SPACE_NAME }])
  const [editing, setEditing] = useState<Space | 'new' | 'device' | null>(null)
  const [name, setName] = useState('')
  const [avatars, setAvatars] = useState<Record<string, string>>({})
  const [draftAvatar, setDraftAvatar] = useState('')
  const avatarRevision = useRef(0)
  const avatarKey = scope + ':space-avatars'
  useEffect(() => {
    let current = true
    const revision = avatarRevision.current
    void readLocal<Record<string, string>>('workspaces', avatarKey).then(saved => {
      if (current && revision === avatarRevision.current) setAvatars(saved ?? {})
    }).catch(() => undefined)
    return () => { current = false }
  }, [avatarKey])
  const [deviceData, setDeviceData] = useState<Workspace>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const dialog = useRef<HTMLDialogElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const creation = useRef<{ id: string; kind: 'new' | 'device'; name: string; source?: Workspace; attached?: boolean } | undefined>(undefined)
  const cacheKey = scope + ':space-list'

  const edited = useRef(0)
  useEffect(() => {
    let active = true
    const generation = edited.current
    const isCurrent = () => active && generation === edited.current
    async function load() {
      const cached = local ? undefined : await readLocal<Space[]>('workspaces', cacheKey).catch(() => undefined)
      if (!isCurrent()) return
      if (cached) {
        setSpaces(current => current.length > 1 ? current : cached)
        if (!open && cached.some(space => space.id === activeId)) return
      }
      try {
        const items = local ? await listSpaces(true) : await refreshSpaceList(scope)
        if (!isCurrent()) return
        setSpaces(items)
        if (!local) void writeLocal('workspaces', cacheKey, items).catch(() => undefined)
      } catch {
        if (isCurrent() && open) setError('Не удалось обновить список пространств. Доступны сохранённые в браузере.')
      }
    }
    void load()
    return () => { active = false }
  }, [activeId, cacheKey, local, open, scope])

  useEffect(() => {
    if (local || !open) return
    let active = true
    void readLocal<CachedWorkspace>('workspaces', 'local').then(cache => {
      if (!active || !cache) return
      const pages = cache.data.pages.filter(page => !page.id.startsWith(LOCAL_GUIDE)).map(page =>
        page.parentId?.startsWith(LOCAL_GUIDE) ? { ...page, parentId: null } : page)
      const databases = cache.data.databases.filter(database => !database.id.startsWith(LOCAL_GUIDE))
      if (pages.length) setDeviceData({ schema: 1, pages, databases })
    }).catch(() => undefined)
    return () => { active = false }
  }, [local, open])

  useEffect(() => {
    if (open && dialog.current && !dialog.current.open) dialog.current.showModal()
  }, [open])
  useEffect(() => { if (editing) input.current?.focus() }, [editing])

  function close() {
    creation.current = undefined
    setOpen(false)
    setEditing(null)
    setError('')
    trigger.current?.focus()
  }

  function edit(space: Space | 'new' | 'device') {
    creation.current = undefined
    setEditing(space)
    setDraftAvatar(typeof space === 'object' ? avatars[space.id] ?? '' : '')
    setName(space === 'new' ? '' : space === 'device' ? 'Заметки с устройства' : space.name)
    setError('')
  }

  async function submit() {
    const title = name.trim()
    if (!editing || !title || busy) return
    setBusy(true)
    setError('')
    try {
      if (editing === 'new' || editing === 'device') {
        const previous = creation.current
        const source = editing === 'device' ? previous?.source ?? deviceData : undefined
        if (editing === 'device' && !source) return
        const operation = previous?.kind === editing && previous.name === title
          ? previous : { id: 'space-' + crypto.randomUUID(), kind: editing, name: title, source, attached: false }
        creation.current = operation
        if (operation.source && !operation.attached) {
          await transferLocalFiles(scope, operation.source)
          operation.attached = true
        }
        const { created: _created, ...space } = await createSpace(local, title, local && !operation.source ? undefined
          : { ownerId: scope, workspace: operation.source ?? { schema: 1, pages: [], databases: [] } }, operation.id)
        const next = spaces.some(item => item.id === space.id) ? spaces : [...spaces, space]
        edited.current++
        setSpaces(next)
        if (!local) {
          rememberSpaceList(scope, next)
          await writeLocal('workspaces', cacheKey, next).catch(() => undefined)
        }
        await choose(space.id)
      } else {
        if (title !== editing.name) await renameSpace(local, scope, editing.id, title)
        if ((avatars[editing.id] ?? '') !== draftAvatar) {
          await updateWorkspaceValue<Record<string, string>>(avatarKey, previous => {
            const next = { ...previous }
            if (draftAvatar) next[editing.id] = draftAvatar
            else delete next[editing.id]
            return next
          })
          avatarRevision.current++
          setAvatars(await readLocal<Record<string, string>>('workspaces', avatarKey) ?? {})
        }
        const next = spaces.map(space => space.id === editing.id ? { ...space, name: title } : space)
        edited.current++
        setSpaces(next)
        if (!local) {
          rememberSpaceList(scope, next)
          await writeLocal('workspaces', cacheKey, next).catch(() => undefined)
        }
      }
      creation.current = undefined
      setEditing(null)
    } catch (cause) {
      const message = cause && typeof cause === 'object' && 'message' in cause ? String(cause.message) : ''
      setError(message ? 'Не удалось сохранить пространство. ' + message : 'Не удалось сохранить пространство.')
    } finally { setBusy(false) }
  }

  const active = spaces.find(space => space.id === activeId)
  return <MediaScope.Provider value="local">
    <button ref={trigger} type="button" className="brand space-trigger" aria-haspopup="dialog" aria-expanded={open}
      aria-label="Переключить пространство" onClick={() => { setError(''); setOpen(true) }}>
      <span className="space-avatar space-avatar-brand"><SpaceAvatar value={avatars[activeId]} size={35}/></span>
      <span className="space-brand-copy"><strong>InLife</strong><small>{active?.name ?? 'Пространство'}</small></span>
      <ChevronsUpDown size={15} aria-hidden="true" />
    </button>
    {open && <DismissibleDialog ref={dialog} onClose={close} className="cloud-dialog workspace-picker" aria-labelledby="workspaces-heading"
      onCancel={event => { if (busy || switching) event.preventDefault() }}>
      <header className="dialog-top">
        <h2 id="workspaces-heading">Пространства</h2>
        <button type="button" className="icon-button" disabled={busy || switching} aria-label="Закрыть" onClick={() => dialog.current?.close()}><X size={18}/></button>
      </header>
      <ul className="space-list">
        {spaces.map(space => <li key={space.id}>
          <button type="button" className="space-choice" aria-current={space.id === activeId ? 'true' : undefined}
            disabled={busy || switching} onClick={() => space.id === activeId ? dialog.current?.close() : void choose(space.id)}>
            <span className="space-avatar"><SpaceAvatar value={avatars[space.id]}/></span><span className="space-choice-name">{space.name}</span>{space.id === activeId && <Check size={16} aria-hidden="true" />}
          </button>
          <button type="button" className="icon-button" aria-label={'Переименовать «' + space.name + '»'} disabled={busy || switching || !ready}
            onClick={() => edit(space)}><Pencil size={15} /></button>
        </li>)}
      </ul>
      {deviceData && !local && !editing && <button className="button ghost small" type="button" disabled={busy || switching}
        onClick={() => edit('device')}>Скопировать заметки с устройства</button>}
      {editing === 'device' && <p className="settings-empty">Страниц к копированию: {deviceData?.pages.length ?? 0}. Они попадут в отдельное облачное пространство. Локальная версия сохранится.</p>}
      {editing ? <div className="space-edit">
        {typeof editing === 'object' && <div className="space-avatar-edit">
          <span>Аватар</span>
          <IconPicker anchored value={draftAvatar || undefined} fallback="home" defaultIcon={SpaceAvatar} className="space-avatar-button"
            size={32} label="Изменить аватар пространства" onChange={setDraftAvatar} onReset={() => setDraftAvatar('')}/>
        </div>}
        <form className="space-form" onSubmit={event => { event.preventDefault(); void submit() }}>
          <label htmlFor="space-name">Название пространства</label>
          <input ref={input} id="space-name" required maxLength={70} value={name} onChange={event => setName(event.target.value)} />
          <div className="space-form-actions">
            <button type="submit" className="button primary small" disabled={busy || !name.trim()}>{editing === 'new' ? 'Создать' : 'Сохранить'}</button>
            <button type="button" className="button ghost small" disabled={busy} onClick={() => setEditing(null)}>Отмена</button>
          </div>
        </form>
      </div> : <button type="button" className="button secondary small" disabled={busy || switching || !ready} onClick={() => edit('new')}>
        <Plus size={16}/> Новое пространство
      </button>}
      {switching && <p role="status">Переключаем пространство…</p>}
      {(switchError || error) && <p role="alert" className="error-text">{switchError || error}</p>}
    </DismissibleDialog>}
  </MediaScope.Provider>
}
