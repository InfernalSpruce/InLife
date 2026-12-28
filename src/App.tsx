import { blockPath } from './blockReferences'
import { PageNavigation } from './PageNavigationButtons'
import { indexPageChildren } from './pageHierarchy'
import { NativeTitleBar, nativeTitleBar } from './NativeTitleBar'
import { PageLinkCard } from './PageLinkCard'
import type { RecordAction } from './RecordActions'
import { duplicateRecords, duplicateWorkspaceItem } from './recordCopies'
import { updateSyncedPages } from './syncedBlocks'
import { portableColumnProps } from './columnWidths'
import { copyTree } from './useBlockRange'
import { changeRecordBatch, type RecordBatch } from './recordBatch'
import { PageExportDialog } from './PageExportDialog'
import { ExportIndicator, PageExports, usePageExports, type ExportOptions } from './pageExportTasks'
import { readPageState, snapshotPage } from './pageExportSnapshot'
import { fieldFallback } from './model'
import { PageQuickDialog, PageRowActions, type PageAction } from './PageRowActions'
import { SidePage } from './SidePage'
import { MediaScope, PageCover, PageCoverPreview } from './PageMedia'
import { PageOutline, PageSettings } from './PageSettings'
import { ChatGPTSettings, ChatGPTPageAction, hasChatGPT } from './ChatGPTDialog'
import { PageHistoryDialog } from './PageHistoryDialog'
import { restorePageHistory, type PageHistoryEntry } from './pageHistory'
import { readSyncQueue, syncQueueEvent, syncQueueKey } from './syncQueue'
import { ResizeGrip } from './ResizeGrip'
import { backlinksByPage } from './backlinks'
import { FeedbackButton } from './FeedbackDialog'
import { StorageUsage } from './StorageUsage'
import { Startup, WorkspaceBoundary } from './Startup'
import { UpdateAction, UpdateNotice, UpdateNotes, useAppUpdates } from './AppUpdates'
import { CloudSetup } from './CloudSetup'
import { cloudSignInMessage } from './cloudConnection'
import { MobileSidebarEdge, useMobileLayout } from './MobileBlockTools'
import { isNativeAndroid, readCloudProject } from './cloudConfiguration'
import { version } from '../package.json'
import { blockPlacements, editorSchema } from './editorSchema'
import { LinkDatabaseDialog } from './LinkDatabaseDialog'
import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { ChevronDown, ChevronRight, ChevronsLeft, ChevronsRight, Cloud, CloudAlert, CloudCheck, CloudOff, Download, Ellipsis, FileText, Menu, MessageSquareText, Moon, PanelsTopLeft, Plus, RotateCcw, Search, Settings, Star, Sun, Trash2, Upload, X } from 'lucide-react'
import type { Session } from '@supabase/supabase-js'
import { DatabaseTable, EditableCell } from './DatabaseTable'
import { Editor } from './Editor'
import { IconPicker, itemIcon } from './IconPicker'
import { RecordPreview } from './RecordPreview'
import { ancestry, createPage, DEFAULT_TABLE_VIEW, HOME_ID, newRecordCells, titleOf, changeWorkspaceOption, removeFieldOption, statusOptions, type Cell, type Database, type Field, type Page, type RecordTemplate, type ViewLayout, type Workspace } from './model'
import { cloud, isCopyScope, isLocalScope, readPendingSyncSpaces } from './storage'
import { useWorkspace } from './useWorkspace'
import { searchBreadcrumb, searchWorkspace, type SearchHit, type SearchMode } from './workspaceSearch'
import { BuildinImport } from './BuildinImportPanel'
import { ImportArtifactsDialog } from './ImportArtifactsDialog'
import { MAIN_SPACE, spaceFromUrl, spaceUrl, workspaceKey } from './spaces'
import type { OptionActions } from './CellPickers'
import { SharePageButton, SharedPageView } from './PageShare'
import { SpacePicker } from './SpacePicker'
import { canNestPage, movePageInTree, pageDragType, type DropPosition } from './pageMove'
import { NotesImportDialog } from './NotesImportDialog'
import { BackupDialog } from './BackupDialog'
import { clearViewLink, linkedViewId, carryDatabaseViews } from './viewLinks'
import { emptyWorkspaceTrash, restorePages, visibleWorkspacePages } from './pageBranches'
import { WorkspaceTrash } from './WorkspaceTrash'
import { mergeBuildinWorkspace } from './buildinImport'
import { applyRecordCellEdits, changeDatabaseField, deleteWorkspaceField, mirrorRecordRelations } from './relationCleanup'
import { clearDriveAccess } from './googleDrive'
import { pageViewScope, usePageScroll, usePageViews } from './pageViewState'

const searchPageSize = 40
const searchModes: [SearchMode, string][] = [['all', 'Везде'], ['titles', 'По заголовкам'], ['records', 'Записи баз']]

const syncLabels = {
  loading: 'Загрузка', local: 'На устройстве', saving: 'Сохранение…', saved: 'Синхронизировано',
  offline: 'Ожидает сети', error: 'Ошибка синхронизации',
}

type TreeDrag = {
  source: string | null
  setSource: (id: string | null) => void
  move: (id: string, target: string | null, position: DropPosition) => void
}

function PageTree({ pages, groups, selected, openPage, addChild, act, drag, changeIcon, parent = null }: {
  pages: Page[]; groups: ReadonlyMap<string | null, Page[]>; selected: string; openPage: (id: string) => void; parent?: string | null
  addChild: (id: string) => void; act: (page: Page, action: PageAction) => void; drag: TreeDrag
  changeIcon: (id: string, icon: string) => void
}) {
  const [toggled, setToggled] = useState<Set<string>>(new Set())
  const [drop, setDrop] = useState<{ id: string; position: DropPosition } | null>(null)
  useEffect(() => { if (!drag.source) setDrop(null) }, [drag.source])
  return <ul className="page-tree">{(groups.get(parent) ?? []).map(page => {
    const hasChildren = groups.has(page.id)
    const expanded = hasChildren && (toggled.has(page.id))
    return <li key={page.id}>
      <div className={'tree-line' + (page.id === selected ? ' current' : '')}
        data-page-drop-target={page.id} data-page-drop={drop?.id === page.id ? drop.position : undefined}
        onDragOver={event => {
          if (!drag.source || drag.source === page.id || !event.dataTransfer.types.includes(pageDragType)) return
          const rect = event.currentTarget.getBoundingClientRect()
          const relative = (event.clientY - rect.top) / rect.height
          const position = relative < .22 ? 'before' : relative > .78 ? 'after' : 'inside'
          if (!canNestPage(pages, drag.source, position === 'inside' ? page.id : page.parentId)) {
            setDrop(null)
            return
          }
          event.preventDefault()
          event.dataTransfer.dropEffect = 'move'
          if (drop?.id !== page.id || drop.position !== position) setDrop({ id: page.id, position })
        }}
        onDragLeave={event => {
          if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) setDrop(null)
        }}
        onDrop={event => {
          if (!drag.source || drop?.id !== page.id || event.dataTransfer.getData(pageDragType) !== drag.source) return
          event.preventDefault()
          drag.move(drag.source, page.id, drop.position)
          if (drop.position === 'inside') setToggled(previous => {
            const next = new Set(previous)
            next.add(page.id)
            return next
          })
          drag.setSource(null)
          setDrop(null)
        }}>
        {hasChildren ? <button className="tree-toggle" aria-label={(expanded ? 'Свернуть ' : 'Развернуть ') + titleOf(page)}
          aria-expanded={expanded} onClick={() => setToggled(previous => {
            const next = new Set(previous)
            if (next.has(page.id)) next.delete(page.id)
            else next.add(page.id)
            return next
          })}>{expanded ? <ChevronDown size={14} /> : <ChevronRight size={14} />}</button> : <span className="tree-spacer" />}
        <IconPicker portal value={page.icon} fallback="file" className="tree-page-icon" size={17}
          label={'Изменить иконку «' + titleOf(page) + '»'} onChange={icon => changeIcon(page.id, icon)}/>
        <button type="button" className="tree-page tree-page-name" draggable aria-current={page.id === selected ? 'page' : undefined}
          onClick={() => openPage(page.id)}
          onDragStart={event => {
            event.dataTransfer.setData(pageDragType, page.id)
            event.dataTransfer.effectAllowed = 'move'
            drag.setSource(page.id)
          }}
          onDragEnd={() => drag.setSource(null)}>
          <span>{titleOf(page)}</span>
        </button>
        <PageRowActions page={page} act={act} addChild={() => {
          setToggled(previous => {
            const next = new Set(previous)
            next.add(page.id)
            return next
          })
          addChild(page.id)
        }} />
      </div>
      {expanded && <PageTree pages={pages} groups={groups} selected={selected} openPage={openPage} parent={page.id} addChild={addChild} act={act} drag={drag} changeIcon={changeIcon} />}
    </li>
  })}</ul>
}

function downloadJson(data: unknown, name: string) {
  const file = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' })
  const url = URL.createObjectURL(file)
  const link = document.createElement('a')
  link.download = name.replace(/[<>:"/\\|?*]/g, '_')
  link.href = url
  link.click()
  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
}

function exportWorkspace(data: Workspace) {
  downloadJson(data, 'listva-' + new Date().toISOString().slice(0, 10) + '.json')
}

function CloudDialog({ session, close, status, sync, readRecovery, syncError, settle }: {
  session: Session | null; close: () => void; status: keyof typeof syncLabels; sync: () => Promise<unknown>
  readRecovery: () => Promise<{ at: string; data: Workspace }[]>; syncError: string; settle: () => Promise<boolean>
}) {
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState(false)
  const [signingIn, setSigningIn] = useState(false)
  const [slowSignIn, setSlowSignIn] = useState(false)
  const [changingPassword, setChangingPassword] = useState(false)
  const [chooseProject, setChooseProject] = useState(false)
  const [showGuide, setShowGuide] = useState(false)
  const [dialog, setDialog] = useState<HTMLDialogElement | null>(null)
  useEffect(() => { if (dialog && !dialog.open) dialog.showModal() }, [dialog])
  useEffect(() => {
    if (!signingIn) return
    const timer = window.setTimeout(() => setSlowSignIn(true), 8000)
    return () => window.clearTimeout(timer)
  }, [signingIn])
  return <dialog ref={setDialog} onClose={close} className="cloud-dialog" aria-labelledby="cloud-title">
    <div className="dialog-top">
      <div className="dialog-title"><div className="dialog-icon"><Cloud size={19} aria-hidden="true" /></div><h2 id="cloud-title">{showGuide ? 'Настройка синхронизации и веб-доступа' : 'Облачная синхронизация'}</h2></div>
      <button className="icon-button" aria-label="Закрыть" onClick={close}><X size={20} /></button>
    </div>
    {showGuide ? <CloudSetup guide settle={settle} back={() => setShowGuide(false)} /> : <>
    {(!cloud || chooseProject) && <CloudSetup settle={settle} existing={chooseProject} back={chooseProject ? () => setChooseProject(false) : undefined} />}
    {cloud && session && <>
      <p>Вы вошли как <strong>{session.user.email}</strong>.</p>
      <p>Чтобы перенести заметки с устройства, откройте список пространств и выберите «Скопировать заметки с устройства».</p>
      <p role="status">{syncLabels[status]}</p>
      {syncError && <p className="error-text">{syncError}</p>}
      {changingPassword ? <form onSubmit={async event => {
        event.preventDefault()
        if (!cloud) return
        const fields = new FormData(event.currentTarget)
        const nextPassword = String(fields.get('newPassword') ?? '')
        setNotice('')
        if (nextPassword !== fields.get('confirmPassword')) {
          setError('Пароли не совпадают.')
          return
        }
        setBusy(true)
        setError('')
        const { error } = await cloud.auth.updateUser({ password: nextPassword })
        setBusy(false)
        if (error) {
          setError(error.code === 'same_password'
            ? 'Выберите пароль, который отличается от текущего.'
            : error.code === 'weak_password'
              ? 'Supabase отклонил этот пароль. Попробуйте более длинный пароль.'
              : error.message)
          return
        }
        setChangingPassword(false)
        setNotice('Пароль изменён. Используйте его при входе на других устройствах.')
      }}>
        <label>Новый пароль<input name="newPassword" type="password" autoComplete="new-password" minLength={8} required autoFocus /></label>
        <label>Повторите пароль<input name="confirmPassword" type="password" autoComplete="new-password" minLength={8} required /></label>
        <div className="cloud-actions">
          <button className="button primary" disabled={busy}>{busy ? 'Сохранение…' : 'Сохранить пароль'}</button>
          <button className="button secondary" type="button" disabled={busy} onClick={() => {
            setError('')
            setChangingPassword(false)
          }}>Отмена</button>
        </div>
      </form> : <div className="cloud-actions">
        <button className="button primary" type="button" disabled={status === 'saving' || status === 'loading'}
          onClick={() => void sync()}>Синхронизировать сейчас</button>
        <button className="button secondary" disabled={busy} onClick={() => {
          setError('')
          setNotice('')
          setChangingPassword(true)
        }}>Сменить пароль</button>
        <button className="button ghost" disabled={busy} onClick={async () => {
          if (!cloud) return
          setBusy(true)
          try {
            if (!await settle()) {
              setError('Правки ещё не сохранены. Повторите сохранение перед выходом.')
              return
            }
            const { error } = await cloud.auth.signOut()
            if (error) setError(error.message)
            else close()
          } catch {
            setError('Не удалось выйти из аккаунта.')
          } finally { setBusy(false) }
        }}>Выйти из аккаунта</button>
      </div>}
      {!changingPassword && <button className="button ghost small" type="button" onClick={async () => {
        try {
          const copies = await readRecovery()
          if (copies.length === 1) exportWorkspace(copies[0].data)
          else if (copies.length) downloadJson(copies, 'InLife-история-локальных-правок.json')
          else setNotice('На этом устройстве пока нет резервной копии несинхронизированных правок.')
        } catch { setNotice('Не удалось прочитать резервную копию.') }
      }}>Скачать резервные копии правок</button>}
    </>}
    {cloud && !session && !chooseProject && <form onSubmit={async event => {
      event.preventDefault()
      if (!cloud || busy) return
      setBusy(true)
      setSigningIn(true)
      setSlowSignIn(false)
      setError('')
      try {
        const { error } = await cloud.auth.signInWithPassword({ email: email.trim(), password })
        if (!error) {
          close()
          return
        }
        setError(error.code === 'invalid_credentials'
          ? 'Почта или пароль не подошли. Если «InLife» уже открыта в другом браузере, там можно проверить почту и сменить пароль.'
          : error.code === 'email_not_confirmed'
            ? 'Подтвердите почту для аккаунта «InLife» и повторите вход.'
            : cloudSignInMessage(error))
      } catch {
        setError('Не удалось завершить вход. Повторите попытку.')
      } finally {
        setSigningIn(false)
        setSlowSignIn(false)
        setBusy(false)
      }
    }}>
      <p>Введите почту и пароль InLife, которые используете на другом устройстве.</p>
      {isNativeAndroid && <p className="cloud-connection-name">{readCloudProject()?.url.replace('https://', '') ?? 'Подключён проект InLife'}</p>}
      <label>Почта<input type="email" autoComplete="username" value={email} required onChange={event => setEmail(event.target.value)} /></label>
      <label>Пароль<input type="password" autoComplete="current-password" value={password} required onChange={event => setPassword(event.target.value)} /></label>
      <button className="button primary" disabled={busy}>{busy ? 'Вход…' : 'Войти'}</button>
      {slowSignIn && <p role="status">Ждём ответ Supabase. Это может занять до минуты.</p>}
      {isNativeAndroid && <button className="button secondary" type="button" disabled={busy}
        onClick={() => { setError(''); setPassword(''); setChooseProject(true) }}>Подключить другой проект Supabase</button>}
    </form>}
    {cloud && !chooseProject && !changingPassword && <div className="cloud-actions">
      <button className="button secondary" type="button" disabled={busy} onClick={() => setShowGuide(true)}>Инструкция по синхронизации и веб-доступу</button>
    </div>}
    {notice && <p role="status">{notice}</p>}
    {error && <p role="alert" className="error-text">{error}</p>}
    </>}
  </dialog>
}

function WorkspaceView({ scope, spaceId, switchSpace, pendingCount, session, restoringSession, theme, toggleTheme }: {
  restoringSession: boolean; scope: string; spaceId: string; switchSpace: (id: string) => void; pendingCount: number; session: Session | null; theme: 'light' | 'dark'; toggleTheme: () => void
}) {
  const copy = isCopyScope(scope)
  const { data, change, status, error, recovered, dismissRecovery, readRecovery, retry, settle, getPageHistory, applyPageHistory, repairImportArtifacts, currentWorkspace } = useWorkspace(scope, spaceId)
  const [importBusy, setImportBusy] = useState(false)
  const updates = useAppUpdates(async () => !importBusy && (await settle()) !== 'failed')
  const lastPageKey = 'listva:last-page:' + workspaceKey(scope, spaceId)
  const tabsKey = lastPageKey + ':tabs'
  function hashPage() {
    try { return decodeURIComponent(location.hash.slice(1)) }
    catch { return location.hash.slice(1) }
  }
  const [initialTabs] = useState(() => {
    const pageId = hashPage() || sessionStorage.getItem(lastPageKey) || HOME_ID
    try {
      const stored = JSON.parse(sessionStorage.getItem(tabsKey) ?? 'null') as { active: string; items: { id: string; pageId: string }[]; closed?: string[] } | null
      const closed = Array.isArray(stored?.closed) ? stored.closed.filter(id => typeof id === 'string').slice(-10) : []
      if (stored?.items?.length === 0 && !location.hash) return { active: '', items: [], closed }
      if (stored?.items?.length && stored.items.every(item => typeof item.id === 'string' && typeof item.pageId === 'string')
        && stored.items.some(item => item.id === stored.active)) {
        return { ...stored, closed, items: stored.items.map(item => item.id === stored.active && location.hash ? { ...item, pageId } : item) }
      }
    } catch { }
    return { active: 'first', items: [{ id: 'first', pageId }], closed: [] as string[] }
  })
  const [tabs, setTabs] = useState(initialTabs.items)
  const [activeTab, setActiveTab] = useState(initialTabs.active)
  const [closedTabs, setClosedTabs] = useState(initialTabs.closed)
  const selected = tabs.find(tab => tab.id === activeTab)?.pageId ?? HOME_ID
  const setSelected = useCallback((pageId: string) => setTabs(items => items.map(tab =>
    tab.id === activeTab && tab.pageId !== pageId ? { ...tab, pageId } : tab)), [activeTab])
  useEffect(() => { sessionStorage.setItem(tabsKey, JSON.stringify({ active: activeTab, items: tabs, closed: closedTabs })) }, [tabsKey, activeTab, tabs, closedTabs])
  const [switching, setSwitching] = useState(false)
  const [spacesOpen, setSpacesOpen] = useState(false)
  const [switchError, setSwitchError] = useState('')
  async function goToSpace(id: string) {
    if (id === spaceId || switching) return
    if (importBusy) { setSwitchError('Дождись завершения импорта, чтобы переключить пространство.'); return }
    setSwitchError('')
    setSwitching(true)
    try {
      const result = await settle(true)
      if (result === 'failed') {
        setSwitchError('Правки ещё не удалось сохранить. Повторите попытку перед переключением.')
        return
      }
      switchSpace(id)
    } finally { setSwitching(false) }
  }
  function pageUrl(id: string) {
    const url = spaceUrl(spaceId)
    if (copy) url.searchParams.set('copy', scope)
    if (id !== HOME_ID) url.hash = encodeURIComponent(id)
    return url.href
  }
  const [query, setQuery] = useState('')
  const [searchMode, setSearchMode] = useState<SearchMode>('all')
  const [shownResults, setShownResults] = useState(searchPageSize)
  const [draggedPage, setDraggedPage] = useState<string | null>(null)
  function moveTreePage(id: string, target: string | null, position: DropPosition) {
    change(workspace => {
      const pages = movePageInTree(workspace.pages, id, target, position)
      return pages === workspace.pages ? workspace : { ...workspace, pages }
    })
  }
  const deferredQuery = useDeferredValue(query)
  const searchInput = useRef<HTMLInputElement>(null)
  const searchResults = useRef<HTMLUListElement>(null)
  const [reveal, setReveal] = useState<{ pageId: string; path: number[] } | null>(null)
  const [sidebarHidden, setSidebarHidden] = useState(() => localStorage.getItem('listva-sidebar-hidden') === 'true')
  const [sidebarWidth, setSidebarWidth] = useState(() => Math.max(200, Math.min(520, Number(localStorage.getItem('listva-sidebar-width')) || 262)))
  const [recentTrash, setRecentTrash] = useState<string[]>([])
  useEffect(() => {
    if (!recentTrash.length) return
    const timeout = window.setTimeout(() => setRecentTrash([]), 7000)
    return () => window.clearTimeout(timeout)
  }, [recentTrash])
  const [quickDialog, setQuickDialog] = useState<{ id: string; mode: 'rename' | 'move' } | null>(null)
  const [sidePageId, setSidePageId] = useState('')
  const [sideWidth, setSideWidth] = useState(() => Math.max(300, Math.min(780, Number(localStorage.getItem('listva-side-width')) || 420)))
  const [linkDatabase, setLinkDatabase] = useState<{ pageId: string; insert: (id: string) => void } | null>(null)
  function saveSidebarHidden(hidden: boolean) {
    setSidebarHidden(hidden)
    localStorage.setItem('listva-sidebar-hidden', String(hidden))
  }
  useEffect(() => {
    const dismiss = (event: PointerEvent) => {
      if (!(event.target instanceof Node)) return
      document.querySelectorAll<HTMLDetailsElement>('details.popover[open]').forEach(details => {
        if (!details.contains(event.target as Node)) details.open = false
      })
    }
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || !(event.target instanceof Element)) return
      const details = event.target.closest<HTMLDetailsElement>('details.popover[open]')
      if (details) {
        details.open = false
        details.querySelector('summary')?.focus()
      }
    }
    document.addEventListener('pointerdown', dismiss)
    document.addEventListener('keydown', escape)
    return () => {
      document.removeEventListener('pointerdown', dismiss)
      document.removeEventListener('keydown', escape)
    }
  }, [])
  const [mobileMenu, setMobileMenu] = useState(false)
  const [mobileTabs, setMobileTabs] = useState(false)
  const mobile = useMobileLayout()
  const [mobileBlocksSelected, setMobileBlocksSelected] = useState(false)
  const [clearMobileSelection, setClearMobileSelection] = useState(0)
  const [cloudDialog, setCloudDialog] = useState(false)
  const [settingsShown, setSettingsShown] = useState(false)
  const [aiSettings, setAiSettings] = useState(false)
  const [aiRequest, setAiRequest] = useState(0)
  useEffect(() => {
    try {
      if (cloud && sessionStorage.getItem('inlife:show-cloud-sign-in') === '1') {
        sessionStorage.removeItem('inlife:show-cloud-sign-in')
        setCloudDialog(true)
      }
    } catch { }
  }, [])
  const [importOpen, setImportOpen] = useState(false)
  const [notesImportOpen, setNotesImportOpen] = useState(false)
  const [backupOpen, setBackupOpen] = useState(false)
  const [artifactOpen, setArtifactOpen] = useState(false)
  const [pageHistory, setPageHistory] = useState<{ pageId: string; versions: PageHistoryEntry[] }>()
  const [exportOpen, setExportOpen] = useState(false)
  const [exportSelection, setExportSelection] = useState<{ page: Page; blocks: Page['blocks'] }>()
  const exports = usePageExports()
  const [fileError, setFileError] = useState('')
  const [newPage, setNewPage] = useState('')
  const recordViewFields = useRef(new Map<string, string[]>())
  const [preview, setPreview] = useState<{ pageId: string; databaseId: string; mode: 'side' | 'center' } | null>(null)
  const panesByTab = useRef(new Map<string, { side: string; preview: typeof preview }>())
  const activeViews = usePageViews(workspaceKey(scope, spaceId))
  const [legacyViews] = useState<Record<string, string>>(() => {
    try { return JSON.parse(sessionStorage.getItem(tabsKey + ':views') ?? '{}') ?? {} } catch { return {} }
  })

  useEffect(() => {
    const followHash = () => {
      const id = hashPage() || HOME_ID
      if (activeTab) setSelected(id)
      else if (location.hash) {
        const tabId = crypto.randomUUID()
        setTabs([{ id: tabId, pageId: id }])
        setActiveTab(tabId)
      }
      sessionStorage.setItem(lastPageKey, id)
    }
    const followHistory = () => {
      savePageScroll()
      setReveal(null)
      setPreview(null)
      setSidePageId('')
      followHash()
    }
    if (location.hash) followHash()
    window.addEventListener('hashchange', followHistory)
    window.addEventListener('popstate', followHistory)
    return () => {
      window.removeEventListener('hashchange', followHistory)
      window.removeEventListener('popstate', followHistory)
    }
  }, [activeTab, lastPageKey, setSelected])

  const allPages = useMemo(() => data?.pages ?? [], [data?.pages])
  const pages = useMemo(() => visibleWorkspacePages(allPages), [allPages])
  const pageMap = useMemo(() => new Map(pages.map(page => [page.id, page])), [pages])
  const hiddenPageIds = useMemo(() => new Set(allPages.filter(page => !pageMap.has(page.id)).map(page => page.id)), [allPages, pageMap])
  const rowIds = useMemo(() => {
    const ids = new Set<string>()
    for (const database of data?.databases ?? []) for (const row of database.rows) ids.add(row.pageId)
    return ids
  }, [data?.databases])
  const pageTree = useMemo(() => pages.filter(item => !rowIds.has(item.id)), [pages, rowIds])
  const pageGroups = useMemo(() => indexPageChildren(pageTree), [pageTree])
  const firstPage = pageTree.find(item => !item.parentId) ?? pageTree[0]
  const page = activeTab ? pageMap.get(selected) ?? firstPage : undefined
  useEffect(() => {
    if (!data || page || location.hash || tabs.length !== 1 || tabs[0].id !== 'first' || tabs[0].pageId !== HOME_ID) return
    setTabs([])
    setActiveTab('')
  }, [data, page, tabs])
  const path = page ? ancestry(pages, page.id) : []
  const CurrentPageIcon = itemIcon(page?.icon)
  const placed = useMemo(() => blockPlacements(page?.blocks ?? []), [page?.blocks])
  const backlinks = useMemo(() => backlinksByPage(pages), [pages]).get(page?.id ?? '')
  const favorites = useMemo(() => pages.filter(item => item.favorite), [pages])
  const sidePage = pageMap.get(sidePageId)
  const parentsFor = useCallback((id: string) => pageTree.filter(item => {
    const seen = new Set<string>()
    let candidate: Page | undefined = item
    while (candidate && !seen.has(candidate.id)) {
      if (candidate.id === id) return false
      seen.add(candidate.id)
      candidate = candidate.parentId ? pageMap.get(candidate.parentId) : undefined
    }
    return true
  }), [pageTree, pageMap])
  const pageId = page?.id
  const moveTargets = useMemo(() => pageId && !rowIds.has(pageId) ? parentsFor(pageId) : undefined, [pageId, rowIds, parentsFor])
  const matches = useMemo(() => searchWorkspace(pages, data?.databases ?? [], deferredQuery, searchMode, hiddenPageIds), [pages, data?.databases, deferredQuery, searchMode, hiddenPageIds])
  const searching = query.trim().length > 0
  const updatingSearch = query !== deferredQuery

  useEffect(() => {
    function focusSearch(event: KeyboardEvent) {
      if (event.isComposing || !(event.ctrlKey || event.metaKey) || event.altKey) return
      const editing = event.target instanceof Element && event.target.closest('.bn-editor')
      if (!(event.code === 'KeyF' && event.shiftKey) && !(event.code === 'KeyK' && !event.shiftKey && !editing)) return
      if (document.querySelector('dialog[open], .block-menu-layer:popover-open')) return
      event.preventDefault()
      if (window.innerWidth <= 680) setMobileMenu(true)
      else setSidebarHidden(false)
      requestAnimationFrame(() => { searchInput.current?.focus(); searchInput.current?.select() })
    }
    window.addEventListener('keydown', focusSearch)
    return () => window.removeEventListener('keydown', focusSearch)
  }, [])

  function openSearchHit(hit: SearchHit) {
    openPage(hit.page.id)
    if (hit.block) setReveal({ pageId: hit.page.id, path: hit.block })
    setQuery('')
    setSearchMode('all')
  }


  function openPage(id: string, blockId?: string) {
    savePageScroll()
    const path = blockId && blockPath(pageMap.get(id)?.blocks ?? [], blockId)
    setReveal(path ? { pageId: id, path } : null)
    setPreview(null)
    setSidePageId('')
    if (activeTab) {
      const destination = pageUrl(id)
      if (destination !== location.href) history.pushState(null, '', destination)
      setSelected(id)
    } else addTab(id)
    sessionStorage.setItem(lastPageKey, id)
    setFileError('')
    setLinkDatabase(null)
    setMobileMenu(false)
  }

  function switchTab(id: string, pageId: string) {
    if (id === activeTab) return
    savePageScroll()
    if (activeTab) panesByTab.current.set(activeTab, { side: sidePageId, preview })
    history.replaceState(null, '', pageUrl(pageId))
    sessionStorage.setItem(lastPageKey, pageId)
    setActiveTab(id)
    const panes = panesByTab.current.get(id)
    setPreview(panes?.preview ?? null); setSidePageId(panes?.side ?? ''); setReveal(null); setNewPage('')
  }

  function addTab(pageId = page?.id ?? firstPage?.id ?? HOME_ID) {
    const id = crypto.randomUUID()
    setTabs(items => [...items, { id, pageId }])
    switchTab(id, pageId)
  }

  function closeTab(id: string) {
    const index = tabs.findIndex(tab => tab.id === id)
    const closed = tabs[index]
    if (!closed) return
    setClosedTabs(items => [...items.slice(-9), closed.pageId])
    if (id === activeTab) {
      const next = tabs[index + 1] ?? tabs[index - 1]
      if (next) switchTab(next.id, next.pageId)
      else {
        savePageScroll()
        history.replaceState(null, '', pageUrl(HOME_ID))
        sessionStorage.removeItem(lastPageKey)
        setActiveTab('')
        setPreview(null); setSidePageId(''); setReveal(null); setNewPage('')
      }
    }
    panesByTab.current.delete(id)
    setTabs(items => items.filter(tab => tab.id !== id))
    requestAnimationFrame(() => mainShell.current?.querySelector<HTMLButtonElement>(
      '.workspace-tab[data-active=true] .workspace-tab-select, .workspace-tab-add')?.focus({ preventScroll: true }))
  }

  function reopenTab() {
    const previous = closedTabs.at(-1)
    if (!previous) return
    setClosedTabs(items => items.slice(0, -1))
    addTab(previous)
  }

  function addPage(parentId: string | null, open = true) {
    const next = createPage(parentId, open ? '' : 'Новая подстраница')
    change(workspace => {
      const updated = { ...workspace, pages: [...workspace.pages, next] }
      if (!parentId || !open) return updated
      // Sidebar-created children get a normal link block; deleting it leaves the child in the tree.
      return editWorkspacePage(updated, parentId, parent => ({ ...parent,
        blocks: [...parent.blocks, { id: crypto.randomUUID(), type: 'listvaSubpage', props: { pageId: next.id } }] }))
    })
    if (open) { setNewPage(next.id); openPage(next.id) }
    return next.id
  }

  function editWorkspacePage(workspace: Workspace, id: string, update: (page: Page) => Page) {
      const original = workspace.pages.find(item => item.id === id)
      if (!original) return workspace
      const updated = update(original)
      if (updated === original) return workspace
      const pages = updateSyncedPages(workspace.pages, original, updated).map((page, index) => {
        const item = workspace.pages[index]
        const next = page === item ? item : { ...page, editedAt: new Date().toISOString(), editedBy: session?.user.email }
        if (next.blocks === item.blocks) return next
        const before = blockPlacements(item.blocks).databases
        const after = blockPlacements(next.blocks).databases
        if (!before.size && !after.size) return next
        const databaseIds = [...new Set([...next.databaseIds.filter(db => !before.has(db) || after.has(db)), ...after])]
        const linkedViews = { ...next.linkedViews }
        for (const id of after) {
          if (next.databaseIds.includes(id)) continue
          const source = workspace.databases.find(database => database.id === id)
          if (source) linkedViews[id] = structuredClone(source.views ?? [DEFAULT_TABLE_VIEW])
        }
        return { ...next, databaseIds, linkedViews }
      })
      return { ...workspace, pages }
  }

  function updatePage(id: string, update: (page: Page) => Page) {
    change(workspace => editWorkspacePage(workspace, id, update))
  }

  function updateDatabase(id: string, update: (database: Database) => Database) {
    change(workspace => ({ ...workspace, databases: workspace.databases.map(database => database.id === id ? update(database) : database) }))
  }

  function addDatabase(pageId: string, layout?: ViewLayout) {
    const initialField = layout === 'board' ? { id: crypto.randomUUID(), name: 'Состояние', kind: 'multi-select' as const, options: ['Запланировано', 'В процессе', 'Готово'] }
      : layout === 'calendar' || layout === 'timeline' ? { id: crypto.randomUUID(), name: 'Дата', kind: 'date' as const } : undefined
    const database: Database = { id: crypto.randomUUID(), name: 'Новая база', fields: initialField ? [initialField] : [], rows: [],
      ...(layout ? { views: [{ ...DEFAULT_TABLE_VIEW, layout, name: '', displayFieldId: initialField?.id }] } : {}) }
    change(workspace => ({
      ...workspace,
      databases: [...workspace.databases, database],
      pages: workspace.pages.map(item => item.id === pageId ? { ...item, databaseIds: [...item.databaseIds, database.id] } : item),
    }))
    return database.id
  }

  function copyPageLink(id: string) {
    void navigator.clipboard.writeText(pageUrl(id))
      .catch(() => setFileError('Не удалось скопировать ссылку.'))
  }

  function sendToTrash(ids: string[]) {
    const selected = new Set(ids)
    change(workspace => ({ ...workspace, pages: workspace.pages.map(item => selected.has(item.id)
      ? { ...item, trashed: true } : item) }))
    setRecentTrash(ids)
  }

  function restoreFromTrash(ids: string[]) {
    change(workspace => ({ ...workspace, pages: restorePages(workspace.pages, ids) }))
    setRecentTrash(current => current.filter(id => !ids.includes(id)))
  }

  function runPageAction(item: Page, action: PageAction) {
    switch (action) {
      case 'favorite':
        updatePage(item.id, current => ({ ...current, favorite: !current.favorite }))
        break
      case 'duplicate': {
        const id = crypto.randomUUID()
        change(workspace => duplicateWorkspaceItem(workspace, item.id, id, session?.user.email))
        if (currentWorkspace()?.pages.some(page => page.id === id)) openPage(id)
        break
      }
      case 'copy': copyPageLink(item.id); break
      case 'rename': case 'move': setQuickDialog({ id: item.id, mode: action }); break
      case 'trash':
        sendToTrash([item.id])
        if (page?.id === item.id || path.some(ancestor => ancestor.id === item.id)) openPage(HOME_ID)
        break
      case 'side': if (matchMedia('(max-width: 680px)').matches) { openPage(item.id); break } changeSide(() => { setPreview(null); setSidePageId(item.id); setMobileMenu(false) }); break
      case 'new-tab': window.open(pageUrl(item.id), '_blank', 'noopener,noreferrer'); break
    }
  }

  function optionActions(databaseId: string): OptionActions {
    return {
      change: (field, option, name, color) => change(workspace => changeWorkspaceOption(workspace, databaseId, field.id, option, name, color)),
      remove: (field, option) => updateDatabase(databaseId, database => removeFieldOption(database, field.id, option)),
      reorder: (field, source, target) => updateDatabase(databaseId, database => ({
        ...database, fields: database.fields.map(current => {
          if (current.id !== field.id) return current
          const order = [...statusOptions(current)]
          const from = order.indexOf(source), to = order.indexOf(target)
          if (from < 0 || to < 0 || from === to) return current
          order.splice(from, 1)
          order.splice(to, 0, source)
          return { ...current, options: order }
        }),
      })),
    }
  }

  function setCell(databaseId: string, rowId: string, fieldId: string, value: Cell) {
    setCells(databaseId, rowId, { [fieldId]: value })
  }

  function setCells(databaseId: string, rowId: string, values: Record<string, Cell>) {
    change(workspace => {
      const source = workspace.databases.find(database => database.id === databaseId)
      const row = source?.rows.find(entry => entry.id === rowId)
      if (!source || !row) return workspace
      const editedAt = new Date().toISOString()
      const edited = { ...row, cells: applyRecordCellEdits(source.fields, row.cells, values) }
      return mirrorRecordRelations({ ...workspace, databases: workspace.databases.map(database => database.id === databaseId ? {
        ...database, rows: database.rows.map(entry => entry.id === rowId ? edited : entry),
      } : database), pages: workspace.pages.map(page => page.id === row.pageId
        ? { ...page, editedAt, editedBy: session?.user.email } : page) }, databaseId, [{ before: row, after: edited }])
    })
  }

  function addRow(databaseId: string, cells: Record<string, Cell> = {}, title?: string, template?: RecordTemplate, parentRowId?: string, afterRowId?: string) {
    const next = createPage(null, title ?? template?.title ?? '', template?.icon ?? 'file')
    next.createdAt = next.editedAt = new Date().toISOString()
    next.createdBy = next.editedBy = session?.user.email
    if (template) {
      next.blocks = structuredClone(template.blocks).map(copyTree)
      next.cover = template.cover
      next.coverPosition = template.coverPosition
    }
    const rowId = crypto.randomUUID()
    change(workspace => {
      const database = workspace.databases.find(database => database.id === databaseId)
      if (!database) return workspace
      const supplied = { ...template?.cells, ...cells }
      const values = newRecordCells(database.fields, supplied)
      const after = afterRowId ? database.rows.findIndex(row => row.id === afterRowId) : -1
      const rows = [...database.rows]
      const created = { id: rowId, pageId: next.id, parentRowId, cells: values }
      rows.splice(after < 0 ? rows.length : after + 1, 0, created)
      return mirrorRecordRelations({ ...workspace, pages: [...workspace.pages, next],
        databases: workspace.databases.map(database => database.id === databaseId ? { ...database, rows } : database) },
      databaseId, [{ after: created }])
    })
    return next.id
  }

  const previewPage = preview && pageMap.get(preview.pageId)
  const previewDatabase = preview && data?.databases.find(database => database.id === preview.databaseId)
  const previewRow = previewDatabase?.rows.find(row => row.pageId === preview?.pageId)
  const rowDatabase = data?.databases.find(database => database.rows.some(row => row.pageId === page?.id))
  const activeRow = rowDatabase?.rows.find(row => row.pageId === page?.id)
  const rowDatabaseHost = rowDatabase && (pages.find(item => item.databaseIds.includes(rowDatabase.id) && !item.linkedViews?.[rowDatabase.id])
    ?? pages.find(item => item.databaseIds.includes(rowDatabase.id)))

  function renderDatabase(id: string, host = page, exportMode?: 'current' | 'full', recordPages = pageMap) {
    if (!host || !data) return null
    const database = data.databases.find(item => item.id === id)
    if (!database) return null
    const linkedViews = host.linkedViews?.[id]
    const placement = host.id + '/' + id
    const explicitView = linkedViewId(placement)
    const configuredViews = linkedViews ?? database.views
    const availableViews = configuredViews?.length ? configuredViews : [DEFAULT_TABLE_VIEW]
    const remembered = activeViews.active(placement) ?? legacyViews[activeTab + '/' + placement]
    const activeId = availableViews.some(view => view.id === explicitView) ? explicitView
      : availableViews.some(view => view.id === remembered) ? remembered : undefined
    const render = (tab?: string) => <DatabaseTable key={activeTab + '/' + placement + (tab ?? '')} exportMode={exportMode} databases={data.databases} database={linkedViews ? { ...database, views: linkedViews } : database}
      pages={recordPages} hiddenPageIds={hiddenPageIds} openPage={(pageId, mode, hiddenFields) => {
        recordViewFields.current.set(pageId, hiddenFields)
        if (!matchMedia('(max-width: 680px)').matches && (mode === 'side' || mode === 'center')) { changeSide(() => { setSidePageId(''); setPreview({ pageId, databaseId: id, mode }) }) }
        else openPage(pageId)
      }} renameRow={(rowPageId, title) => updatePage(rowPageId, item => ({ ...item, title }))}
      recordAction={(row, action: RecordAction) => {
        if (action === 'tab') addTab(row.pageId)
        if (action === 'open') openPage(row.pageId)
        if (action === 'side' && matchMedia('(max-width: 680px)').matches) openPage(row.pageId)
        else if (action === 'side') changeSide(() => { setSidePageId(''); setPreview({ pageId: row.pageId, databaseId: id, mode: 'side' }) })
        if (action === 'copy') copyPageLink(row.pageId)
        if (action === 'trash') sendToTrash([row.pageId])
      }}
      duplicateRecords={pageIds => {
        change(workspace => duplicateRecords(workspace, id, pageIds, session?.user.email))
      }} trashRecords={sendToTrash}
      updateTitleIcon={icon => updateDatabase(id, item => ({ ...item, titleIcon: icon }))}
      updateTitleName={titleFieldName => updateDatabase(id, item => ({ ...item, titleFieldName }))}
      rename={name => updateDatabase(id, item => ({ ...item, name }))}
      changeTemplates={exportMode ? undefined : update => updateDatabase(id, update)}
      templateTheme={theme}
      updateViews={update => {
        if (linkedViews) {
          updatePage(host.id, item => ({ ...item, linkedViews: { ...item.linkedViews, [id]: update(item.linkedViews?.[id]) } }))
        } else {
          updateDatabase(id, item => ({ ...item, views: update(item.views) }))
        }
      }}
      viewId={tab ?? activeId}
      copyView={viewId => {
        const url = new URL(pageUrl(host.id))
        url.hash = host.id
        url.searchParams.set('view', placement + '/' + viewId)
        void navigator.clipboard.writeText(url.href)
          .catch(() => setFileError('Не удалось скопировать ссылку на вид.'))
      }} selectView={viewId => {
        clearViewLink(placement)
        activeViews.select(placement, viewId)
      }}
      scope={scope} addRow={(cells, title, template, parent, after) => addRow(id, cells, title, template, parent, after)}
      addField={(name, kind, sourceId) => {
        const idOfField = crypto.randomUUID()
        updateDatabase(id, item => {
          const source = item.fields.find(field => field.id === sourceId)
          const fields = [...item.fields, { ...(source ? structuredClone(source) : {}), id: idOfField, name, kind, pairedRelationId: undefined }]
          const copyCell = <T extends { cells: Record<string, Cell> }>(row: T): T => sourceId && sourceId in row.cells
            ? { ...row, cells: { ...row.cells, [idOfField]: structuredClone(row.cells[sourceId]) } } : row
          if (sourceId === 'title') return { ...item, fields, rows: item.rows.map(row => ({
            ...row, cells: { ...row.cells, [idOfField]: titleOf(pageMap.get(row.pageId)) },
          })) }
          return source ? { ...item, fields, rows: item.rows.map(copyCell), templates: item.templates?.map(copyCell) } : { ...item, fields }
        })
        return idOfField
      }} deleteField={idOfField => change(workspace => deleteWorkspaceField(workspace, id, idOfField))}
      optionActions={optionActions(id)}
      removeOption={(fieldId, option) => updateDatabase(id, item => removeFieldOption(item, fieldId, option))}
      updateField={(idOfField, update) => updateDatabase(id, item => changeDatabaseField(item, idOfField, update))}
      updateCell={(row, field, value) => setCell(id, row.id, field.id, value)}
      moveRow={(row, cells) => setCells(id, row.id, cells)}
      commitBatch={exportMode ? undefined : (batch: RecordBatch, undo = false) => {
        let applied: RecordBatch['changes'] = []
        change(workspace => {
          const result = changeRecordBatch(workspace, id, batch, undo, session?.user.email)
          applied = result.applied
          return result.workspace
        })
        return applied
      }}
    />
    return exportMode === 'full' ? <div className="export-database-views">{availableViews.map(view => render(view.id))}</div> : render()

  }

  function editorLinks(host: Page, exportMode?: 'current' | 'full') {
    return {
      destinations: pages,
      openAiSettings: exportMode ? undefined : () => setAiSettings(true),
      toSubpage: (title: string, blocks: Page['blocks']) => {
        const child = createPage(host.id, title)
        const databaseIds = [...blockPlacements(blocks).databases]
        change(workspace => ({ ...workspace, pages: [...workspace.pages, { ...child, blocks, databaseIds }] }))
        return child.id
      },
      sendToPage: (id: string, blocks: Page['blocks'], move: boolean) => {
        const comments: NonNullable<Page['blockComments']> = {}
        const transfer = (block: Page['blocks'][number]): Page['blocks'][number] => {
          const newId = move && block.id ? block.id : crypto.randomUUID()
          const notes = block.id && host.blockComments?.[block.id]
          if (notes) comments[newId] = [...notes]
          return { ...block, id: newId, props: move ? block.props : portableColumnProps(block), children: block.children?.map(transfer) } as Page['blocks'][number]
        }
        const transferred = blocks.map(transfer)
        change(workspace => {
          const source = workspace.pages.find(target => target.id === host.id && !target.trashed)
          const before = workspace.pages.find(target => target.id === id && !target.trashed)
          if (id === host.id || !source || !before) return workspace
          const withDestination = editWorkspacePage(workspace, id, target => ({ ...target,
            blocks: [...target.blocks, ...transferred], blockComments: { ...target.blockComments, ...comments },
          }))
          const selected = new Set(blocks.map(block => block.id).filter(Boolean))
          const remove = (items: Page['blocks']): Page['blocks'] => items.flatMap(block => {
            if (selected.has(block.id)) return []
            return [block.children?.length ? { ...block, children: remove(block.children) } : block]
          })
          const placed = !move ? withDestination : editWorkspacePage(withDestination, host.id, source => ({ ...source,
            blocks: remove(source.blocks),
            blockComments: Object.fromEntries(Object.entries(source.blockComments ?? {}).filter(([key]) => !Object.hasOwn(comments, key))),
          }))
          const remaining = placed.pages.find(target => target.id === source.id) ?? source
          return { ...placed, pages: placed.pages.map(target => target.id === id
            ? carryDatabaseViews(source, remaining, before, target, move) : target) }
        })
      },
      saveComment: (id: string, text: string) => updatePage(host.id, target => ({ ...target,
        blockComments: { ...target.blockComments, [id]: [...(target.blockComments?.[id] ?? []), text] },
      })),
      getPage: (id: string) => pageMap.get(id),
      pageHref: pageUrl,
      openPage: exportMode ? undefined : openPage,
      updateIcon: (id: string, icon: string) => updatePage(id, item => ({ ...item, icon })),
      renderDatabase: (id: string) => renderDatabase(id, host, exportMode),
      exportBlocks: exportMode ? undefined : (blocks: Page['blocks']) => {
        setExportSelection({ page: host, blocks })
        setExportOpen(true)
      },
      renderPageLink: (id: string, style: import('./editorSchema').PageLinkStyle,
        change?: (props: Partial<import('./editorSchema').PageLinkStyle>) => void) => {
        const target = pageMap.get(id)
        if (!target) return <span className="unavailable-page-link">Страница недоступна или перемещена в корзину</span>
        return <PageLinkCard page={target} style={style} href={pageUrl(id)}
          movePage={exportMode ? undefined : source => moveTreePage(source, id, 'inside')}
          navigate={exportMode ? undefined : () => openPage(id)} change={exportMode ? undefined : change}
          updateIcon={exportMode ? undefined : icon => updatePage(id, item => ({ ...item, icon }))}/>
      },
    }
  }
  function renderHeading(host: Page, exportMode?: 'current' | 'full') {
    const database = data?.databases.find(item => item.rows.some(row => row.pageId === host.id))
    const record = database?.rows.find(row => row.pageId === host.id)
    const renderProperty = (field: Field) => database && record ? <div className="record-property" key={field.id}>
      <span className="record-property-name">{(() => {
        const Icon = itemIcon(field.icon, fieldFallback(field.kind))
        return field.kind !== 'date' || (field.icon && field.icon !== 'date') ? <Icon size={15} aria-hidden="true" /> : null
      })()}<span className="property-label" title={field.name}>{field.name}</span></span>
      <EditableCell field={field} value={record.cells[field.id]} context={{ row: record, page: host,
        fields: database.fields, databases: data!.databases, pages: pageMap, hiddenPageIds, scope }} options={optionActions(database.id)}
        update={value => setCell(database.id, record.id, field.id, value)} />
    </div> : null
    const hiddenIds = new Set([...(host.hiddenPropertyIds ?? []), ...(recordViewFields.current.get(host.id) ?? database?.views?.[0]?.hiddenFieldIds ?? [])])
    const hidden = database?.fields.filter(field => hiddenIds.has(field.id)) ?? []
    return (
          <div className={'page-heading' + (host.id === HOME_ID ? ' hero' : '')}>
            <IconPicker value={host.icon} fallback="file" className="page-icon" size={62} label="Изменить иконку страницы"
              onChange={icon => updatePage(host.id, item => ({ ...item, icon }))} />
            <h1><input className={record ? "record-title-desktop" : undefined} key={host.id} aria-label="Название страницы" placeholder="Без названия" value={host.title}
              autoFocus={!exportMode && newPage === host.id} onChange={event => {
                const title = event.target.value
                updatePage(host.id, item => ({ ...item, title }))
              }} onKeyDown={event => { if (event.key === 'Enter' && !event.nativeEvent.isComposing) event.currentTarget.blur() }} />{record && !exportMode && <span className="record-title-mobile">
                <span aria-hidden="true">{host.title || 'Без названия'}</span>
                <textarea aria-label="Название записи" rows={2} placeholder="Без названия" value={host.title} onChange={event => {
                  const title = event.currentTarget.value.replace(/\n/g, '')
                  updatePage(host.id, item => ({ ...item, title }))
                }} onKeyDown={event => { if (event.key === 'Enter' && !event.nativeEvent.isComposing) { event.preventDefault(); event.currentTarget.blur() } }} />
              </span>}</h1>
            {!!database?.fields.length && record && <section className="record-properties" aria-label="Свойства записи">
              {database.fields.filter(field => exportMode === 'full' || !hiddenIds.has(field.id)).map(renderProperty)}
              {!!hidden.length && !exportMode && <details className="record-hidden-properties"><summary>Скрытые поля ({hidden.length})</summary>{hidden.map(renderProperty)}</details>}
            </section>}
            {host.showOutline && <PageOutline page={host} />}
            <div className="editor-container">
              <WorkspaceBoundary key={activeTab + '/' + host.id} page leave={exportMode ? undefined : () => {
                const fallback = pages.find(item => item.id !== host.id)
                if (fallback) openPage(fallback.id)
                else closeTab(activeTab)
              }}>
              <Editor key={activeTab + '/' + host.id} page={host} readOnly={!!exportMode} aiRequest={!exportMode && host.id === page?.id ? aiRequest : undefined} onMobileSelection={setMobileBlocksSelected} clearMobileSelection={clearMobileSelection} reveal={reveal?.pageId === host.id ? reveal : null} scope={scope} theme={exportMode ? 'light' : theme} onError={setFileError}
                createSubpage={() => addPage(host.id, false)}
                createDatabase={layout => addDatabase(host.id, layout)}
                linkablePages={pages.filter(item => item.id !== host.id)}
                chooseDatabase={data!.databases.some(database => !host.databaseIds.includes(database.id)) ? insert => setLinkDatabase({ pageId: host.id, insert }) : undefined}
                {...editorLinks(host, exportMode)}
                onChange={blocks => updatePage(host.id, item => ({ ...item, blocks }))} />
              </WorkspaceBoundary>
            </div>
          </div>
    )
  }
  function exportRender(host: Page, mode: 'current' | 'full') {
    const placements = blockPlacements(host.blocks)
    return <div className="main-shell">
      {host.cover && <PageCover value={host.cover} position={host.coverPosition} change={() => {}} readOnly/>}
      <main className={'content' + (host.fullWidth ? ' content-wide' : '') + (host.smallText ? ' content-small' : '') + (host.cover ? ' has-page-cover' : '')} data-page-font={host.font}>
        {renderHeading(host, mode)}
        {host.databaseIds.filter(id => !placements.databases.has(id)).map(id => <div key={id}>{renderDatabase(id, host, mode)}</div>)}
      </main>
    </div>
  }
  const split = !!sidePage || !!(previewPage && preview?.mode === 'side')
  const mainShell = useRef<HTMLDivElement>(null)
  const pageScroller = useRef<HTMLDivElement>(null)
  function startExport({ format, descendants, current, folders }: ExportOptions) {
    if (!page || !data) return false
    const fragment = exportSelection
    const completeDatabase = !!fragment && blockPlacements(fragment.blocks).databases.size > 0
    if (completeDatabase) current = false
    const includePages = completeDatabase || descendants && !fragment
    const selected = new Set(fragment?.blocks.map(block => block.id))
    const host = fragment ? { ...fragment.page, blocks: fragment.blocks, cover: undefined, databaseIds: [] } : page
    const destination = fragment ? 'Блоки — ' + titleOf(host) : titleOf(host)
    return exports.start(destination, format, async (signal, report) => {
      const source = fragment ? Array.from(document.querySelectorAll<HTMLElement>('.notes-editor')).find(editor =>
        editor.querySelector('[data-id="' + CSS.escape(fragment.blocks[0]?.id ?? '') + '"]'))?.closest<HTMLElement>('.main-shell')
        ?? mainShell.current : mainShell.current
      const state = current && source ? readPageState(source, fragment?.page ?? host) : undefined
      if (state && fragment) state.hiddenPaths = new Set()
      if ((format === 'pdf' || format === 'png') && source) {
        const width = Math.max(240, source.clientWidth)
        const hasSelection = !fragment || !!source.querySelector('[data-id="' + CSS.escape(fragment.blocks[0]?.id ?? '') + '"]')
        const snapshot = current && hasSelection ? snapshotPage(source, width, true, fragment ? selected : undefined) : undefined
        const { exportVisual } = await import('./pageExportVisual')
        const render = fragment ? (item: Page, mode: 'current' | 'full') => item.id !== host.id ? exportRender(item, mode) : <div className="main-shell">
          <main className="content" data-page-font={host.font}><Editor page={item} readOnly scope={scope} theme="light"
            onError={() => {}} onChange={() => {}} {...editorLinks(item, mode)} /></main></div> : exportRender
        return exportVisual(format, data, host, includePages, scope, width, snapshot, render, current, state, signal, report, destination)
      }
      const { exportFile } = await import('./pageExport')
      return exportFile(format, data, host, includePages, scope, state, folders, signal, !!fragment)
    })
  }
  const savePageScroll = usePageScroll(page ? pageViewScope(workspaceKey(scope, spaceId), page.id) : undefined,
    nativeTitleBar ? pageScroller : mainShell, nativeTitleBar || split && !mobile, !!(reveal?.pageId === page?.id && reveal) || !!new URLSearchParams(location.search).get('block'), nativeTitleBar)
  const changeSide = (action: () => void) => {
    savePageScroll()
    action()
  }
  const resizeSide = <ResizeGrip className="side-pane-grip" label="Ширина правой панели" size={sideWidth} min={300} max={780} reverse
    onResize={setSideWidth} onCommit={width => { setSideWidth(width); localStorage.setItem('listva-side-width', String(width)) }} />
  const workspaceTabs = <div className="workspace-tabs" id="workspace-tabs" data-mobile-open={mobileTabs} data-export-control>
          <div className="workspace-tab-list" role="group" aria-label="Открытые вкладки">{tabs.map(tab => {
            const tabPage = pageMap.get(tab.pageId) ?? (tab.id === activeTab ? page : undefined)
            const Icon = itemIcon(tabPage?.icon)
            const title = tabPage ? titleOf(tabPage) : 'Страница недоступна'
            return <div key={tab.id} className="workspace-tab" data-active={tab.id === activeTab}>
              <button type="button" className="workspace-tab-select" aria-pressed={tab.id === activeTab} title={title}
                onClick={() => { if (tab.id !== activeTab) switchTab(tab.id, tab.pageId); setMobileTabs(false) }}><span className="chrome-page-icon" aria-hidden="true"><Icon size={15}/></span><span>{title}</span></button>
              <button type="button" className="icon-button workspace-tab-close"
                aria-label={'Закрыть вкладку «' + title + '»'} title="Закрыть вкладку" onClick={() => closeTab(tab.id)}><X size={14}/></button>
            </div>
          })}</div>
          <button type="button" className="icon-button workspace-tab-add" aria-label="Новая вкладка" title="Новая вкладка" onClick={() => addTab()}><Plus size={17}/></button>
          {!!closedTabs.length && <button type="button" className="icon-button workspace-tab-add"
            aria-label="Открыть закрытую вкладку" title="Открыть закрытую вкладку" onClick={reopenTab}><RotateCcw size={15}/></button>}
        </div>
  const homePage = pageMap.get(HOME_ID) ?? pages.find(item => !item.parentId)
  return <div data-native-chrome={nativeTitleBar || undefined} className={'app-shell' + (sidebarHidden ? ' sidebar-hidden' : '') + (split ? ' has-side-pane' : '')}
    style={{ '--sidebar-width': sidebarWidth + 'px', '--side-width': sideWidth + 'px' } as CSSProperties}>
    {nativeTitleBar && <NativeTitleBar tabs={workspaceTabs} home={homePage ? () => openPage(homePage.id) : undefined}/> }
    {mobileMenu && <button className="mobile-backdrop" aria-label="Закрыть меню" onClick={() => setMobileMenu(false)} />}
    <aside className={'sidebar' + (mobileMenu ? ' shown' : '')}>
      {mobile && mobileMenu && <MobileSidebarEdge close={() => setMobileMenu(false)}/>}
      <div className="sidebar-top">
        {copy ? <div className="brand"><img className="brand-mark inlife-mark" src="/inlife-mark.svg" width="36" height="36" alt="" /><span><strong>InLife</strong><small>Локальная копия</small></span></div>
          : <SpacePicker local={!session} scope={scope} activeId={spaceId} ready={Boolean(data)} switching={switching} switchError={switchError}
            open={spacesOpen} setOpen={setSpacesOpen} choose={goToSpace} />}
        <button type="button" className="icon-button workspace-settings-button" data-update={updates.available}
          aria-label={updates.available ? 'Настройки InLife, доступно обновление' : 'Настройки «InLife»'}
          title={updates.available ? 'Доступно обновление' : 'Настройки'} popoverTarget="workspace-settings">
          <Settings size={17} />{updates.available && <span className="settings-update-mark" aria-hidden="true"><Download size={10}/></span>}
        </button>
        <button className="icon-button sidebar-hide" aria-label="Скрыть левое меню" title="Скрыть левое меню"
          onClick={() => { setMobileMenu(false); if (window.innerWidth > 680) saveSidebarHidden(true) }}><ChevronsLeft size={19} /></button>
      </div>
      <label className="search"><Search size={17} aria-hidden="true" /><input ref={searchInput} type="search"
        aria-label="Поиск по пространству" placeholder="Поиск по пространству" value={query} onChange={event => { setQuery(event.target.value); setShownResults(searchPageSize) }}
        onKeyDown={event => {
          if (event.nativeEvent.isComposing) return
          if (event.key === 'Escape' && searching) {
            event.preventDefault()
            setQuery('')
            setSearchMode('all')
          } else if (searching && !updatingSearch && event.key === 'Enter' && matches.length) {
            event.preventDefault()
            openSearchHit(matches[0])
          } else if (searching && !updatingSearch && event.key === 'ArrowDown') {
            event.preventDefault()
            searchResults.current?.querySelector('button')?.focus()
          }
        }} /></label>
      {searching && <div className="workspace-search-filters" role="group" aria-label="Область поиска">
        {searchModes.map(([mode, label]) => <button key={mode} className="button ghost small" type="button"
          aria-pressed={searchMode === mode} onClick={() => { setSearchMode(mode); setShownResults(searchPageSize); searchInput.current?.focus({ preventScroll: true }) }}>{label}</button>)}
      </div>}
      <div className="sidebar-scroll">
      {!query.trim() && favorites.length > 0 && <section className="sidebar-favorites" aria-label="Избранное">
        <h2>Избранное</h2>
        <ul className="page-tree">{favorites.map(item => <li className={'tree-line' + (item.id === page?.id ? ' current' : '')} key={item.id}>
            <IconPicker portal value={item.icon} fallback="file" className="tree-page-icon" size={16}
              label={'Изменить иконку «' + titleOf(item) + '»'} onChange={icon => updatePage(item.id, current => ({ ...current, icon }))}/>
            <button type="button" className="tree-page tree-page-name" onClick={() => openPage(item.id)}><span>{titleOf(item)}</span></button>
            <PageRowActions page={item} act={runPageAction} addChild={() => addPage(item.id)} />
          </li>)}</ul>
      </section>}
      <div className="sidebar-heading"><h2 aria-live="polite">{searching ? 'Результаты' + (updatingSearch ? '' : ' · ' + matches.length) : 'Страницы'}</h2>
        <button className="icon-button sidebar-create" aria-label="Новая страница" title="Новая страница" disabled={!data} onClick={() => addPage(null)}><Plus size={19} /></button>
      </div>
      <nav aria-label="Страницы">
        {searching ? <ul ref={searchResults} className="page-tree workspace-search-results" aria-busy={updatingSearch}
          onKeyDown={event => {
            if (event.key === 'Escape') { setQuery(''); setSearchMode('all'); searchInput.current?.focus(); return }
            if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return
            const item = (event.target as HTMLElement).closest('li')
            const adjacent = event.key === 'ArrowUp' ? item?.previousElementSibling : item?.nextElementSibling
            event.preventDefault()
            if (adjacent) adjacent.querySelector('button')?.focus()
            else if (event.key === 'ArrowUp') searchInput.current?.focus()
          }}>
          {!updatingSearch && matches.slice(0, shownResults).map(hit => {
            const item = hit.page
            const context = searchBreadcrumb(item, pageMap, hit.databases)
            const Icon = itemIcon(item.icon)
            return <li className="tree-line" key={item.id}>
              <button type="button" className="tree-page search-result" onClick={() => openSearchHit(hit)}>
                <Icon size={16} aria-hidden="true" />
                <span className="search-result-copy">
                  <strong>{titleOf(item)}</strong>
                  {context && <small className="search-result-path" title={context}>{context}</small>}
                  {hit.snippet && <small>{hit.snippet.before}<mark>{hit.snippet.match}</mark>{hit.snippet.after}</small>}
                </span>
              </button>
            </li>
          })}
          {!updatingSearch && matches.length > shownResults && <li className="search-more">
            <button type="button" className="button ghost small" onClick={() => setShownResults(count => count + searchPageSize)}>Показать ещё</button>
          </li>}
          {!updatingSearch && !matches.length && <li className="empty-search">Совпадений нет</li>}
        </ul> : <PageTree pages={pageTree} groups={pageGroups} selected={page?.id ?? selected} openPage={openPage} addChild={addPage} act={runPageAction}
          changeIcon={(id, icon) => updatePage(id, current => ({ ...current, icon }))}
          drag={{ source: draggedPage, setSource: setDraggedPage, move: moveTreePage }} />}
        {draggedPage && <div className="tree-root-drop" onDragOver={event => {
          if (!event.dataTransfer.types.includes(pageDragType)) return
          event.preventDefault()
          event.dataTransfer.dropEffect = 'move'
        }} onDrop={event => {
          if (event.dataTransfer.getData(pageDragType) !== draggedPage) return
          event.preventDefault()
          moveTreePage(draggedPage, null, 'inside')
          setDraggedPage(null)
        }}>На верхний уровень</div>}
      </nav>
      </div>
      {!session && !copy && <div className="sidebar-feedback"><FeedbackButton/></div>}
      <button type="button" className="button ghost small trash-button" popoverTarget="workspace-trash"><Trash2 size={16} /> Корзина</button>
      <section id="workspace-settings" popover="auto" className="popup workspace-popover" aria-label="Настройки InLife"
        onToggle={event => setSettingsShown(event.newState === 'open')}>
        <button type="button" className="view-menu-item theme-menu-item" onClick={toggleTheme}>
          {theme === 'dark' ? <Moon size={16}/> : <Sun size={16}/>} <span>Тема оформления</span>
          <small>{theme === 'dark' ? 'Тёмная' : 'Светлая'}</small>
        </button>
        <div className="settings-section" role="group" aria-label="Данные">
        <button type="button" className="view-menu-item" disabled={!data} onClick={() => {
          document.getElementById('workspace-settings')?.hidePopover()
          setBackupOpen(true)
        }}><Download size={16} /> Резервная копия</button>
        <button type="button" className="view-menu-item" disabled={!data || switching} onClick={() => {
          document.getElementById('workspace-settings')?.hidePopover()
          setNotesImportOpen(true)
        }}><Upload size={16}/> Импорт Markdown и CSV</button>
        {!copy && <button type="button" className="view-menu-item" onClick={() => {
          document.getElementById('workspace-settings')?.hidePopover(); setImportOpen(true)
        }}><Upload size={16} /> Импорт Buildin</button>}
        {!copy && <button type="button" className="view-menu-item" disabled={!data || switching || importBusy} onClick={() => {
          document.getElementById('workspace-settings')?.hidePopover(); setArtifactOpen(true)
        }}><Search size={16}/> Очистить следы импорта</button>}
        </div>
        {hasChatGPT() && <div className="settings-section">
          <button type="button" className="view-menu-item" onClick={() => {
            document.getElementById('workspace-settings')?.hidePopover()
            setAiSettings(true)
          }}><MessageSquareText size={16}/> <span>ChatGPT</span></button>
        </div>}
        <div className="settings-section"><FeedbackButton settings /></div>
        <StorageUsage key={session?.user.id ?? 'local'} ownerId={session?.user.id} active={settingsShown} />
        <div className="settings-version"><span>Версия {version}</span>{updates.available && <UpdateAction updates={updates}/>}</div>
        {updates.message && <p role="status">{updates.message}</p>}
      </section>
      <WorkspaceTrash pages={allPages} scope={scope} theme={theme} restore={id => restoreFromTrash([id])}
        empty={ids => {
          change(workspace => emptyWorkspaceTrash(workspace, ids))
          setRecentTrash([])
        }}
        renderDatabase={(id, host, records) => renderDatabase(id, host, 'current', records)}
        renderProperties={(host, records) => {
          const database = data?.databases.find(item => item.rows.some(row => row.pageId === host.id))
          const row = database?.rows.find(item => item.pageId === host.id)
          if (!row || !database?.fields.length) return null
          return <section className="record-properties" aria-label="Свойства записи" inert>
            {database.fields.filter(field => !host.hiddenPropertyIds?.includes(field.id)).map(field => <div className="record-property" key={field.id}>
              <span className="record-property-name">{field.name}</span>
              <EditableCell field={field} value={row.cells[field.id]} update={() => { }}
                context={{ row, page: host, fields: database.fields, databases: data!.databases, pages: records, hiddenPageIds, scope }}/>
            </div>)}
          </section>
        }} />
      <ResizeGrip className="sidebar-resize" label="Ширина левого меню" size={sidebarWidth} min={200} max={520}
        onResize={setSidebarWidth} onCommit={width => { setSidebarWidth(width); localStorage.setItem('listva-sidebar-width', String(width)) }} />
    </aside>
    <div className="main-shell" ref={mainShell}>
      <div className="workspace-chrome" data-export-control>
        <UpdateNotice updates={updates} />
        {!copy && <BuildinImport scope={scope} spaceId={spaceId} ready={Boolean(data)} open={importOpen}
          onOpenChange={setImportOpen} onBusyChange={setImportBusy}
          merge={async (archives, repairDates) => {
            change(current => archives.reduce((next, archive) => mergeBuildinWorkspace(next, archive, repairDates), current))
            let result = await settle(true)
            if (result === 'failed') {
              await retry(true)
              result = await settle(true)
            }
            if (result === 'failed') throw new Error('Импортированные страницы пока не удалось сохранить. Повторите импорт.')
            return result
          }} />}
        {!nativeTitleBar && workspaceTabs}
        <header className="topbar">
          <button className="icon-button mobile-toggle" aria-label="Открыть меню" onClick={() => setMobileMenu(true)}><Menu size={23} /></button>
          {sidebarHidden && <button className="icon-button sidebar-show" aria-label="Показать левое меню" title="Показать левое меню"
            onClick={() => saveSidebarHidden(false)}><ChevronsRight size={19} /></button>}
          {!mobile && !nativeTitleBar && <PageNavigation />}
          {mobile && page ? <details className="popover mobile-page-path" key={page.id}>
            <summary aria-label="Показать путь к странице"><span className="chrome-page-icon" aria-hidden="true"><CurrentPageIcon size={15}/></span><strong>{titleOf(page)}</strong><ChevronDown size={14} aria-hidden="true"/></summary>
            <nav className="popup mobile-page-path-list" aria-label="Путь к странице">
              {rowDatabaseHost && !path.some(item => item.id === rowDatabaseHost.id) && <button type="button" className="view-menu-item" onClick={event => { event.currentTarget.closest('details')?.removeAttribute('open'); openPage(rowDatabaseHost.id) }}><FileText size={16}/><span>{rowDatabase?.name}</span></button>}
              {path.map(item => {
                const Icon = itemIcon(item.icon)
                return item.id === page.id ? <div key={item.id} className="mobile-path-current" aria-current="page"><Icon size={16}/><strong>{titleOf(item)}</strong></div>
                  : <button key={item.id} type="button" className="view-menu-item" onClick={event => { event.currentTarget.closest('details')?.removeAttribute('open'); openPage(item.id) }}><Icon size={16}/><span>{titleOf(item)}</span></button>
              })}
            </nav>
          </details> : <nav className="breadcrumbs" aria-label="Путь к странице">
            {rowDatabaseHost && <><button onClick={() => openPage(rowDatabaseHost.id)}>{rowDatabase?.name}</button><ChevronRight size={13} /></>}
            {path.map((item, index) => {
              const Icon = itemIcon(item.icon)
              return <span key={item.id}>
                {index > 0 && <span className="crumb-slash" aria-hidden="true">/</span>}
                {item.id === page?.id ? <strong><span className="chrome-page-icon" aria-hidden="true"><Icon size={15}/></span><span>{titleOf(item)}</span></strong>
                  : <button onClick={() => openPage(item.id)}><span className="chrome-page-icon" aria-hidden="true"><Icon size={15}/></span><span>{titleOf(item)}</span></button>}
              </span>
            })}
          </nav>}
          <div className="top-actions">
            <button type="button" className="icon-button mobile-tabs-toggle" aria-label="Вкладки"
              aria-controls="workspace-tabs" aria-expanded={mobileTabs} onClick={() => setMobileTabs(value => !value)}><PanelsTopLeft size={17}/></button>
            <ExportIndicator />
            {page && data && hasChatGPT() && <ChatGPTPageAction onClick={()=>setAiRequest(value=>value+1)}/>}
            {page && !mobile && <SharePageButton key={page.id} page={page} pages={data?.pages ?? []} space={spaceId} scope={scope} enabled={!!session && !copy} settle={settle} />}
            {copy ? <a className="button ghost small" href={location.pathname}>Основное пространство</a>
              : <button className="button ghost small sync-button" aria-label={session ? syncLabels[status] : 'Войти в InLife'} onClick={() => setCloudDialog(true)}>{!session ? <CloudOff size={17} /> : status === 'saving' || status === 'loading' ? <RotateCcw className="sync-progress-icon" size={17} /> : status === 'error' || status === 'offline' ? <CloudAlert size={17} /> : <CloudCheck size={17} />}<span>{session ? status === 'saved' && pendingCount ? 'Другие пространства синхронизируются' : syncLabels[status] : 'Войти'}</span></button>}
            {page && data && <>
              {!mobile && <button className="icon-button favorite-button" aria-label={page.favorite ? 'Убрать из избранного' : 'Добавить в избранное'}
                aria-pressed={!!page.favorite} title={page.favorite ? 'Убрать из избранного' : 'Добавить в избранное'}
                onClick={() => updatePage(page.id, item => ({ ...item, favorite: !item.favorite }))}><Star size={18} aria-hidden="true" /></button>}
              {mobile && mobileBlocksSelected ? <button className="mobile-selection-done" type="button"
                onClick={() => setClearMobileSelection(value => value + 1)}>Готово</button> : <details className="popover page-options" key={page.id}>
                <summary className="icon-button" aria-label="Настройки страницы" title="Настройки страницы"><Ellipsis size={20} aria-hidden="true" /></summary>
                <PageSettings page={page} fields={rowDatabase?.fields} moveTargets={moveTargets}
                  mobileActions={mobile ? <>
                    <button className="view-menu-item" type="button" aria-pressed={!!page.favorite}
                      onClick={() => updatePage(page.id, item => ({ ...item, favorite: !item.favorite }))}>
                      <Star size={16}/> {page.favorite ? 'Убрать из избранного' : 'Добавить в избранное'}
                    </button>
                  </> : undefined}
                  publication={<SharePageButton menuItem key={page.id} page={page} pages={data.pages} space={spaceId} scope={scope} enabled={!!session && !copy} settle={settle} />}
                  update={settings => updatePage(page.id, item => ({ ...item, ...settings }))}
                  move={parentId => updatePage(page.id, item => ({ ...item, parentId }))}
                  copy={() => { void navigator.clipboard.writeText(pageUrl(page.id))
                    .catch(() => setFileError('Не удалось скопировать ссылку.')) }}
                  openHistory={() => {
                    document.querySelector('.page-options[open]')?.removeAttribute('open')
                    void getPageHistory(page.id).then(versions => setPageHistory({ pageId: page.id, versions }),
                      () => setFileError('Не удалось открыть историю этой страницы.'))
                  }}
                  exportPage={() => {
                    document.querySelector('.page-options[open]')?.removeAttribute('open')
                    setExportOpen(true)
                  }}
                  exportAll={() => exportWorkspace(data)} />
              </details>}
            </>}
          </div>
        </header>
      </div>
      <div className="workspace-page-scroll" ref={pageScroller}>
      {page?.cover && <PageCover value={page.cover} position={page.coverPosition}
        change={cover => updatePage(page.id, item => ({ ...item, cover, coverPosition: item.cover === cover ? item.coverPosition : undefined }))}
        changePosition={coverPosition => updatePage(page.id, item => ({ ...item, coverPosition }))} />}
      <main className={'content' + (page?.fullWidth ? ' content-wide' : '') + (page?.smallText ? ' content-small' : '') + (page?.cover ? ' has-page-cover' : '')} data-page-font={page?.font}>
        {restoringSession && <p className="restore-banner" role="status">Облако долго отвечает. Пока открыты заметки с этого устройства.</p>}
        {switching && <p className="restore-banner" role="status">Переключаем пространство…</p>}
        {copy && <p className="restore-banner">Локальная копия · изменения сохраняются в этом браузере</p>}
        {!!recentTrash.length && <div className="trash-toast" role="status">
          <span>{recentTrash.length === 1 ? 'Перемещено в корзину' : 'Перемещено в корзину · ' + recentTrash.length}</span>
          <button type="button" className="button secondary small" onClick={() => restoreFromTrash(recentTrash)}>Отменить</button>
          <button type="button" className="icon-button" aria-label="Скрыть уведомление о корзине" onClick={() => setRecentTrash([])}><X size={15}/></button>
        </div>}
        {(error || fileError) && <div className="notice" role="alert"><span>{fileError || error}</span>
          <button className="button secondary small" onClick={() => fileError ? setFileError('') : retry()}>{fileError ? 'Закрыть' : 'Повторить'}</button></div>}
        {recovered && <div className="notice" role="status">
          <span>Отдельная копия правок сохранена на этом устройстве.</span>
          {isLocalScope(scope)
            ? <button className="button secondary small" onClick={() => setBackupOpen(true)}>Открыть черновики</button>
            : <button className="button secondary small" onClick={() => exportWorkspace(recovered)}>Скачать копию</button>}
          <button className="icon-button" aria-label="Скрыть сообщение" onClick={dismissRecovery}><X size={15}/></button>
        </div>}
        {!page && status === 'loading' && <Startup compact />}
        {!page && data && !pages.length && <button className="button primary" onClick={() => addPage(null)}><Plus size={16} /> Новая страница</button>}
        {!page && !!pages.length && <section className="workspace-empty-tabs">
          <h1>Вкладки закрыты</h1>
          <button type="button" className="button secondary" onClick={() => closedTabs.length ? reopenTab() : addTab(firstPage?.id)}>
            {closedTabs.length ? 'Открыть закрытую вкладку' : 'Открыть страницу'}
          </button>
        </section>}
        {data && page && <>
          {!page.cover && <PageCover change={cover => updatePage(page.id, item => ({ ...item, cover }))} />}
          {renderHeading(page)}
          {rowDatabase && activeRow && <div className="page-tools">
            <details className="popover">
              <summary className="button secondary small">Сохранить как шаблон</summary>
              <form className="popup template-picker" onSubmit={event => {
                event.preventDefault()
                const form = event.currentTarget
                const name = String(new FormData(form).get('name') ?? '').trim()
                if (!name) return
                const template: RecordTemplate = {
                  id: crypto.randomUUID(), name, title: page.title, icon: page.icon, cover: page.cover, coverPosition: page.coverPosition,
                  blocks: structuredClone(page.blocks), cells: { ...activeRow.cells },
                }
                updateDatabase(rowDatabase.id, current => ({ ...current, templates: [...(current.templates ?? []), template] }))
                form.reset()
                form.closest('details')?.removeAttribute('open')
              }}>
                <label>Название шаблона<input name="name" required maxLength={60} /></label>
                <button className="button primary small">Сохранить шаблон</button>
              </form>
            </details>
          </div>}
          {page.databaseIds.filter(id => !placed.databases.has(id)).map(id => renderDatabase(id))}
          {!!backlinks?.length && <details className="backlinks" key={page.id}>
            <summary><ChevronRight size={14} aria-hidden="true" /> Ссылки на эту страницу <span>{backlinks.length}</span></summary>
            <ul>{backlinks.map(reference => {
              const Icon = itemIcon(reference.page.icon)
              return <li key={reference.page.id}><button type="button" className="tree-page" onClick={() => {
                openPage(reference.page.id)
                setReveal({ pageId: reference.page.id, path: reference.path })
              }}><Icon size={16} aria-hidden="true" /><span>{titleOf(reference.page)}</span></button></li>
            })}</ul>
          </details>}
        </>}
      </main>
      </div>
    </div>
    {exportOpen && page && data && <PageExportDialog key={page.id} start={startExport} running={!!exports.running}
      blockCount={exportSelection?.blocks.length} completeDatabase={!!exportSelection && blockPlacements(exportSelection.blocks).databases.size > 0}
      close={() => { setExportOpen(false); setExportSelection(undefined) }} downloadData={exportSelection ? undefined : () => {
        const ids = new Set([...page.databaseIds, ...blockPlacements(page.blocks).databases, rowDatabase?.id])
        downloadJson({ page, databases: data.databases.filter(database => ids.has(database.id)), record: activeRow }, titleOf(page) + '.json')
        setExportOpen(false)
      }} />}
    {preview && previewPage && previewDatabase && previewRow && <RecordPreview key={preview.pageId}
      scrollKey={pageViewScope(workspaceKey(scope, spaceId) + ':' + preview.mode, preview.pageId)}
      page={previewPage} row={previewRow} context={{ row: previewRow, page: previewPage, fields: previewDatabase.fields,
        databases: data?.databases ?? [], pages: pageMap, hiddenPageIds, scope, open: () => openPage(previewPage.id) }} fields={previewDatabase.fields} hiddenIds={[...(previewPage.hiddenPropertyIds ?? []), ...(recordViewFields.current.get(previewPage.id) ?? previewDatabase.views?.[0]?.hiddenFieldIds ?? [])]} scope={scope} theme={theme} mode={preview.mode}
      resize={resizeSide} editorProps={editorLinks(previewPage)} close={() => changeSide(() => setPreview(null))} navigate={() => openPage(preview.pageId)}
      updatePage={update => updatePage(preview.pageId, update)}
      optionActions={optionActions(previewDatabase.id)}
      updateCell={(fieldId, value) => setCell(previewDatabase.id, previewRow.id, fieldId, value)} />}
    {quickDialog && pageMap.has(quickDialog.id) && <PageQuickDialog key={quickDialog.id + quickDialog.mode}
      page={pageMap.get(quickDialog.id)!} mode={quickDialog.mode} candidates={parentsFor(quickDialog.id)}
      close={() => setQuickDialog(null)} save={value => updatePage(quickDialog.id, item => quickDialog.mode === 'rename'
        ? { ...item, title: value } : { ...item, parentId: value || null })} />}
    {sidePage && <SidePage key={sidePage.id} scrollKey={pageViewScope(workspaceKey(scope, spaceId) + ':side', sidePage.id)} label={titleOf(sidePage)} resize={resizeSide} close={() => changeSide(() => setSidePageId(''))} open={() => openPage(sidePage.id)}>
      <h2>{titleOf(sidePage)}</h2>
      <Editor page={sidePage} scope={scope} theme={theme} {...editorLinks(sidePage)} onError={setFileError}
        onChange={blocks => updatePage(sidePage.id, item => ({ ...item, blocks }))} />
    </SidePage>}
    {linkDatabase && data && page?.id === linkDatabase.pageId && <LinkDatabaseDialog
      databases={data.databases.filter(database => !page.databaseIds.includes(database.id))}
      close={() => setLinkDatabase(null)} choose={database => {
        updatePage(page.id, item => item.databaseIds.includes(database.id) ? item : {
          ...item, databaseIds: [...item.databaseIds, database.id],
          linkedViews: { ...item.linkedViews, [database.id]: (database.views ?? [DEFAULT_TABLE_VIEW]).map(view => ({ ...view })) },
        })
        setLinkDatabase(null)
        linkDatabase.insert(database.id)
      }} />}
    {pageHistory && page?.id === pageHistory.pageId && <PageHistoryDialog key={page.id} page={page}
      versions={pageHistory.versions} close={() => setPageHistory(undefined)}
      restore={(expected, entry, blockIds, properties) => applyPageHistory(expected, workspace => editWorkspacePage(workspace, expected.id, current => {
        const { page: restored, skipped } = restorePageHistory(current, entry, blockIds, properties, editorSchema.blockSchema)
        return skipped.length ? current : restored
      }))} />}
    {aiSettings && <ChatGPTSettings close={()=>setAiSettings(false)}/>}
    {artifactOpen && <ImportArtifactsDialog scope={scope} spaceId={spaceId} current={currentWorkspace} repair={repairImportArtifacts}
      download={downloadJson} close={() => setArtifactOpen(false)} openSpace={id => {setArtifactOpen(false); void goToSpace(id)}}/>}

    {backupOpen && data && <BackupDialog scope={scope} spaceId={spaceId} currentWorkspace={currentWorkspace} close={() => setBackupOpen(false)}
      readRecovery={readRecovery} settle={async () => (await settle(true)) !== 'failed'} />}
    {notesImportOpen && <NotesImportDialog scope={scope} close={() => setNotesImportOpen(false)}
      merge={async (append, first, missing, retryLocal) => {
        change(append)
        let result = await settle(true)
        if (result === 'failed' && retryLocal) {
          await retry(true)
          result = await settle(true)
        }
        if (result === 'failed') throw new Error('Файлы прочитаны, но заметки пока не сохранились. Повторите импорт.')
        openPage(first)
        if (missing) setFileError('Импорт завершён. Не найдено вложений: ' + missing + '.')
      }}/> }
    {cloudDialog && <CloudDialog session={session} status={status} sync={retry} syncError={error} readRecovery={readRecovery} settle={async () => (await settle()) !== 'failed'} close={() => setCloudDialog(false)} />}
    {updates.notes && <UpdateNotes release={updates.notes} close={() => updates.setNotes(null)} />}
  </div>
}

function BackgroundSpaceSync({ scope, id }: { scope: string; id: string }) {
  useWorkspace(scope, id, true)
  return null
}

export function App() {
  const [theme, setTheme] = useState<'light' | 'dark'>(() => {
    const saved = localStorage.getItem('listva-theme')
    if (saved === 'dark' || saved === 'light') return saved
    return matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
  })
  useEffect(() => { document.documentElement.dataset.theme = theme }, [theme])
  const [session, setSession] = useState<Session | null>(null)
  const [ready, setReady] = useState(!cloud)
  const [localWhileRestoring, setLocalWhileRestoring] = useState(false)
  const [spaceId, setSpaceId] = useState(spaceFromUrl)
  const cloudScope = session?.user.id
  const [syncQueue, setSyncQueue] = useState<{ scope: string; ids: string[] }>()
  useEffect(() => { clearDriveAccess() }, [cloudScope])
  useEffect(() => {
    if (!cloudScope) return
    let generation = 0
    const refresh = () => {
      const reading = ++generation
      void readPendingSyncSpaces(cloudScope).catch(() => []).then(persisted => {
        if (reading !== generation) return
        let legacy: string[] = []
        try { legacy = readSyncQueue(localStorage, cloudScope) } catch { /* Browser storage can be restricted. */ }
        const ids = [...new Set([...persisted, ...legacy])].sort()
        setSyncQueue(previous => previous?.scope === cloudScope && previous.ids.length === ids.length &&
          previous.ids.every((id, index) => id === ids[index]) ? previous : { scope: cloudScope, ids })
      })
    }
    const changed = (event: StorageEvent) => { if (!event.key || event.key === syncQueueKey(cloudScope)) refresh() }
    refresh()
    window.addEventListener(syncQueueEvent, refresh)
    window.addEventListener('storage', changed)
    window.addEventListener('focus', refresh)
    window.addEventListener('online', refresh)
    return () => {
      generation++
      window.removeEventListener(syncQueueEvent, refresh)
      window.removeEventListener('storage', changed)
      window.removeEventListener('focus', refresh)
      window.removeEventListener('online', refresh)
    }
  }, [cloudScope])
  useEffect(() => {
    const followSpace = () => setSpaceId(spaceFromUrl())
    window.addEventListener('popstate', followSpace)
    return () => window.removeEventListener('popstate', followSpace)
  }, [])
  function switchSpace(id: string) {
    history.pushState(null, '', spaceUrl(id))
    setSpaceId(id)
  }
  useEffect(() => {
    if (!cloud) return
    const timer = window.setTimeout(() => setLocalWhileRestoring(true), 2500)
    const { data } = cloud.auth.onAuthStateChange((_event, next) => {
      window.clearTimeout(timer)
      setSession(next)
      setReady(true)
    })
    return () => {
      window.clearTimeout(timer)
      data.subscription.unsubscribe()
    }
  }, [])

  const shared = new URLSearchParams(location.search).get('share')
  if (shared !== null) return <SharedPageView token={shared} theme={theme} />
  const requestedCopy = new URLSearchParams(location.search).get('copy')
  const copy = requestedCopy && isCopyScope(requestedCopy) ? requestedCopy : null
  if (!ready && !copy && !localWhileRestoring) return <Startup />
  const scope = copy ?? session?.user.id ?? 'local'
  const activeSpace = copy || !ready ? MAIN_SPACE : spaceId
  const pending = ready && !copy && cloudScope && syncQueue?.scope === cloudScope ? syncQueue.ids.filter(id => id !== activeSpace) : []
  return <PageExports key={scope}><MediaScope.Provider value={scope}>
    {pending.map(id => <BackgroundSpaceSync key={workspaceKey(scope, id)} scope={scope} id={id} />)}
    <WorkspaceView key={workspaceKey(scope, activeSpace)} scope={scope} spaceId={activeSpace} switchSpace={switchSpace}
      pendingCount={pending.length} session={isCopyScope(scope) ? null : session} restoringSession={!ready && !copy} theme={theme} toggleTheme={() => {
    const next = theme === 'dark' ? 'light' : 'dark'
    setTheme(next)
    localStorage.setItem('listva-theme', next)
  }} /></MediaScope.Provider></PageExports>
}
