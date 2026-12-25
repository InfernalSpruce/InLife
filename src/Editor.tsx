import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { filterSuggestionItems, insertOrUpdateBlockForSlashMenu } from '@blocknote/core'
import { syntaxHighlighter } from '@blocknote/code-block'
import { ru } from '@blocknote/core/locales'
import { FormattingToolbarController, getDefaultReactSlashMenuItems, SuggestionMenuController, useCreateBlockNote } from '@blocknote/react'
import { BlockNoteView } from '@blocknote/mantine'
import { FilePlus, Link2 } from 'lucide-react'
import { BlockTypeIcon, blockTypeLabel } from './blockTypeIcons'
import { DriveFileDialog } from './DriveDocument'
import { CalendarLinkDialog } from './GoogleCalendar'
import { EditorBlockControls, textOf, type BlockActionsProps } from './BlockSideMenu'
import { rootBlocks } from './useBlockRange'
import { EditorFormattingToolbar } from './EditorFormattingToolbar'
import { editorBlocks, titleOf, type Page, type ViewLayout } from './model'
import { EmojiCatalogDialog } from './EmojiCatalog'
import { itemIcon } from './IconPicker'
import { normalizeSearch } from './workspaceSearch'
import { resolveBlockReference } from './blockReferences'
import { DismissibleDialog } from './DismissibleDialog'
import { PageLinkPicker } from './PageLinkPicker'
import { layouts } from './ViewSettings'
import { editorSchema, PageBlocks, type PageLinkStyle } from './editorSchema'
import { MediaSizeDialog, MediaSourceDialog } from './EmbeddedMedia'
import { isLiveService, type LiveService } from './embeddedSources'
import { BookmarkDialog, bookmarkUrl, emptyBookmark } from './WebBookmark'
import { resolveFile, uploadFile } from './storage'
import { ChatGPTDialog, hasChatGPT } from './ChatGPTDialog'

const editorDictionary = {
  ...ru,
  slash_menu: {
    ...ru.slash_menu,
    ...Object.fromEntries(Object.entries(ru.slash_menu).filter(([key]) => /^(?:toggle_)?heading(?:_[2-6])?$/.test(key))
      .map(([key, item]) => [key, { ...item, title: item.title.replace(/ уровня$/u, '') }])),
  },
}

export function Editor({ page, reveal, scope, theme, readOnly = false, publicView = false, sharedChecks, onChange, onError, createSubpage, createDatabase, chooseDatabase, renderDatabase, renderPageLink, getPage, updateIcon, linkablePages, destinations, sendToPage, toSubpage, saveComment, exportBlocks, pageHref, openPage, onMobileSelection, clearMobileSelection, aiRequest, openAiSettings }: {
  aiRequest?: number
  openAiSettings?: () => void
  onMobileSelection?: BlockActionsProps['onMobileSelection']
  clearMobileSelection?: number
  pageHref?: (id: string) => string
  openPage?: (id: string, blockId?: string) => void
  exportBlocks?: BlockActionsProps['exportBlocks']
  destinations?: Page[]
  sendToPage?: BlockActionsProps['sendToPage']
  toSubpage?: BlockActionsProps['toSubpage']
  saveComment?: BlockActionsProps['saveComment']
  page: Page
  reveal?: { path: number[] } | null
  scope: string
  theme: 'light' | 'dark'
  readOnly?: boolean
  publicView?: boolean
  sharedChecks?: import('react').ContextType<typeof PageBlocks>['sharedChecks']
  onChange: (blocks: Page['blocks']) => void
  onError: (message: string) => void
  createSubpage?: () => string
  createDatabase?: (layout?: ViewLayout) => string
  linkablePages?: Page[]
  chooseDatabase?: (insert: (id: string) => void) => void
  getPage?: (id: string) => Page | undefined
  updateIcon?: (id: string, icon: string) => void
  renderDatabase?: (id: string) => ReactNode
  renderPageLink?: (id: string, style: PageLinkStyle, change?: (props: Partial<PageLinkStyle>) => void) => ReactNode
}) {
  const attachmentReleases = useRef(new Map<string, () => void>())
  const attachmentAlive = useRef(true)
  const editor = useCreateBlockNote({
    schema: editorSchema,
    extensions: [syntaxHighlighter],
    sideMenu: { hoverMargin: 4096 },
    dictionary: editorDictionary,
    links: { isValidLink: href => {
      try {
        const url = new URL(href, 'https://inlife.invalid')
        return !url.username && !url.password && /^(https?|ftps?|mailto|tel|callto|sms|cid|xmpp):$/.test(url.protocol)
      } catch { return false }
    },
      HTMLAttributes: { target: '_blank', rel: 'noopener noreferrer' } },
    initialContent: editorBlocks(page),
    uploadFile: async file => {
      try {
        return await uploadFile(scope, file)
      } catch (error) {
        onError(error instanceof Error ? error.message : 'Не удалось загрузить файл.')
        throw error
      }
    },
        resolveFileUrl: url => resolveFile(scope, url, release => {
      if (!attachmentAlive.current) { release(); return }
      attachmentReleases.current.get(url)?.()
      attachmentReleases.current.set(url, release)
    }),
  })
  useEffect(() => {
    attachmentAlive.current = true
    return () => { attachmentAlive.current = false; attachmentReleases.current.forEach(release => release()); attachmentReleases.current.clear() }
  }, [editor])
  const applied = useRef(page.blocks)
  const replacing = useRef(false)

  useEffect(() => {
    if (applied.current === page.blocks) return
    const previous = applied.current
    applied.current = page.blocks
    if (JSON.stringify(previous) === JSON.stringify(page.blocks)) return
    replacing.current = true
    try {
      const sources = editor.document
      const target = editorBlocks(page)
      if (sources.length === target.length && sources.every((block, index) => block.id === target[index].id)) {
        function reconcile(block: typeof sources[number], next: Page['blocks'][number]) {
          const { children: previous, ...oldBody } = block
          const { children: incoming = [], ...newBody } = next
          if (JSON.stringify(oldBody) !== JSON.stringify(newBody)) editor.updateBlock(block, newBody)
          if (previous.length !== incoming.length || previous.some((item, index) => item.id !== incoming[index].id)) {
            editor.updateBlock(block, { children: incoming })
            return
          }
          previous.forEach((item, index) => reconcile(item, incoming[index]))
        }
        editor.transact(() => sources.forEach((block, index) => reconcile(block, target[index])))
      } else editor.replaceBlocks(sources, target)
    } finally {
      replacing.current = false
    }
  }, [editor, page.blocks])

  useEffect(() => {
    const url = new URL(location.href)
    let id = url.hash.slice(1) === encodeURIComponent(page.id) ? url.searchParams.get('block') : null
    if (reveal) {
      let blocks = editor.document
      for (const index of reveal.path) {
        const block = blocks[index]
        id = block?.id ?? null
        if (!block) break
        blocks = block.children
      }
    }
    if (!id) return
    const frame = requestAnimationFrame(() => {
      const row = editor.domElement?.querySelector<HTMLElement>('.bn-block[data-id="' + CSS.escape(id) + '"]')
      if (!row) return
      const visualMap = ':scope > :is(.node-listvaMindMap,[data-content-type=listvaMindMap]) .mind-map-widget[data-map-mode=visual]'
      const collapsed: HTMLButtonElement[] = []
      let map = row.querySelector<HTMLElement>(visualMap)
      let parent = row.parentElement?.parentElement?.closest('.bn-block')
      while (parent) {
        map ??= parent.querySelector<HTMLElement>(visualMap)
        const toggle = parent.querySelector<HTMLButtonElement>(':scope > .bn-toggle-frame > .bn-toggle-button[aria-expanded=false]')
        if (toggle) collapsed.unshift(toggle)
        parent = parent.parentElement?.parentElement?.closest('.bn-block') ?? null
      }
      collapsed.forEach(toggle => toggle.click())
      const target = map?.querySelector<HTMLElement>('[data-mind-node="' + CSS.escape(id) + '"]') ?? map ?? row
      target.scrollIntoView({ block: 'center', inline: 'nearest' })
      target.animate([{ backgroundColor: 'rgb(41 131 231 / 22%)' }, { backgroundColor: 'transparent' }], { duration: 1800 })
    })
    return () => cancelAnimationFrame(frame)
  }, [editor, page.id, reveal, readOnly])
  function handleContainerEnter(event: KeyboardEvent) {
    if (event.key !== 'Enter' || event.shiftKey || event.altKey || event.nativeEvent.isComposing || event.defaultPrevented) return
    const target = event.target
    if (!(target instanceof Element) || target.closest('button,input,textarea,select,dialog,[popover]')) return
    if (!editor.isFocused() || !editor.prosemirrorState.selection.empty) return
    if (editor.domElement?.closest('.notes-editor')?.querySelector('[role=listbox]')) return

    const { block } = editor.getTextCursorPosition()
    let last = block
    let parent = editor.getParentBlock(last)
    while (parent && parent.type !== 'listvaCallout' && parent.type !== 'listvaSynced') {
      last = parent
      parent = editor.getParentBlock(parent)
    }
    if (!parent) return
    const exitShortcut = event.ctrlKey || event.metaKey
    const emptyLast = last === block && block.type === 'paragraph' && !block.content.length &&
      !block.children.length && parent.children.length > 1 && parent.children.at(-1)?.id === block.id
    if (!exitShortcut && !emptyLast) return

    event.preventDefault()
    event.stopPropagation()
    editor.transact(() => {
      if (emptyLast) editor.removeBlocks([block])
      const [next] = editor.insertBlocks([{ type: 'paragraph' }], parent, 'after')
      editor.setTextCursorPosition(next)
    })
    editor.focus()
  }
  const group = 'Страницы и базы данных'
  const [emojiAt, setEmojiAt] = useState<string>()
  const existingEmoji = emojiAt ? editor.getBlock(emojiAt) : undefined
  const [linkAt, setLinkAt] = useState<string | null>(null)
  const [referenceAt, setReferenceAt] = useState<Pick<typeof editor.prosemirrorState, 'doc' | 'selection'> & { query: string }>()
  function createReference() {
    const { doc, selection } = editor.prosemirrorState
    if (!selection.empty && selection.$from.sameParent(selection.$to) && selection.$from.parent.isTextblock &&
      selection.$from.parent.type.contentMatch.matchType(doc.type.schema.nodes.listvaPageLink) && editor.getSelectedText().trim()) setReferenceAt({ doc, selection, query: editor.getSelectedText() })
  }
  const [aiAt, setAiAt] = useState<{ doc: typeof editor.prosemirrorState.doc; selection: typeof editor.prosemirrorState.selection; text: string; selected: boolean; replace: boolean; blockIds?: string[] }>()
  function openAi(pageOnly = false) {
    const { doc, selection } = editor.prosemirrorState
    const selected = !pageOnly && !selection.empty && !!editor.getSelectedText().trim()
    setAiAt({ doc, selection, text: selected ? editor.getSelectedText() : doc.textBetween(0, doc.content.size, '\n'), selected,
      replace: selected && selection.$from.sameParent(selection.$to) && selection.$from.parent.isTextblock })
  }
  function openAiBlocks(ids: string[]) {
    const blocks = rootBlocks(editor, ids)
    if (!blocks.length) return
    const { doc, selection } = editor.prosemirrorState
    const editableTypes = ['paragraph', 'heading', 'bulletListItem', 'numberedListItem', 'checkListItem', 'toggleListItem', 'quote', 'codeBlock']
    setAiAt({ doc, selection, selected: true, blockIds: blocks.map(block => block.id),
      text: blocks.map((block, index) => (blocks.length > 1 ? 'Блок ' + (index + 1) + ':\n' : '') + textOf(block.content)).join('\n\n'),
      replace: blocks.every(block => editableTypes.includes(block.type) && Array.isArray(block.content)) })
  }
  const lastAiRequest = useRef(aiRequest)
  useEffect(() => {
    if (lastAiRequest.current === aiRequest) return
    lastAiRequest.current = aiRequest
    if (aiRequest !== undefined && !readOnly && !publicView && hasChatGPT()) openAi(true)
  }, [aiRequest])
  function applyAi(text: string, replace: boolean) {
    if (!aiAt || editor.prosemirrorState.doc !== aiAt.doc) {
      onError('Страница изменилась. Открой ChatGPT снова.')
      setAiAt(undefined)
      return
    }
    const blocks = aiAt.blockIds && rootBlocks(editor, aiAt.blockIds)
    if (blocks && blocks.length !== aiAt.blockIds!.length) {
      onError('Выбранные блоки изменились. Открой ChatGPT снова.')
      setAiAt(undefined)
      return
    }
    const rewrites = blocks && (blocks.length === 1 ? [text] : text.trim().split(/\r?\n/))
    if (blocks && replace && (!aiAt.replace || rewrites?.length !== blocks.length)) return
    editor.transact(tr => {
      if (blocks && replace) {
        blocks.forEach((block, index) => editor.updateBlock(block, { content: rewrites![index] }))
      } else if (replace) {
        tr.setSelection(aiAt.selection)
        editor.insertInlineContent(text)
      } else {
        const lines = text.split(/\r?\n/).map(line => ({ type: 'paragraph' as const, content: line }))
        editor.insertBlocks(lines, blocks?.at(-1) ?? editor.document.at(-1)!, 'after')
      }
    })
    setAiAt(undefined)
    requestAnimationFrame(() => editor.focus())
  }
  const [driveAt, setDriveAt] = useState<string | null>(null)
  const [calendarAt, setCalendarAt] = useState<string | null>(null)
  const [liveAt, setLiveAt] = useState<{ id: string; service: LiveService }>()
  const [assetAt, setAssetAt] = useState<string>()
  const selectedAsset = assetAt ? editor.getBlock(assetAt) : undefined
  const [sizeAt, setSizeAt] = useState<string>()
  const sizing = sizeAt ? editor.getBlock(sizeAt) : undefined
  const [bookmark, setBookmark] = useState<{ id: string; url: string; pasted?: boolean; doc: typeof editor.prosemirrorState.doc; selection: typeof editor.prosemirrorState.selection }>()
  const [blockReference, setBlockReference] = useState<{ pageId: string; blockId: string; label: string; url: string; doc: typeof editor.prosemirrorState.doc; selection: typeof editor.prosemirrorState.selection }>()
  const referenceDialog = useRef<HTMLDialogElement>(null)
  useEffect(() => { if (blockReference && !referenceDialog.current?.open) referenceDialog.current?.showModal() }, [!!blockReference])
  function insertBlockReference(named: boolean) {
    const saved = blockReference
    setBlockReference(undefined)
    if (!saved || editor.prosemirrorState.doc !== saved.doc) return
    editor.transact(tr => {
      tr.setSelection(saved.selection)
      editor.insertInlineContent([{ type: 'listvaPageLink', props: { pageId: saved.pageId, blockId: saved.blockId, keepInline: true }, content: [{ type: 'text', text: named ? saved.label.trim() || 'Блок' : saved.url, styles: {} }] }])
    })
    requestAnimationFrame(() => editor.focus())
  }
  function insertExternalLink(raw: string, label: string) {
    const saved = bookmark
    setBookmark(undefined)
    const url = bookmarkUrl(raw)
    if (!saved || !url || !label.trim()) return
    if (editor.prosemirrorState.doc !== saved.doc || !editor.getBlock(saved.id)) {
      onError('Текст изменился. Вставьте ссылку снова.')
      return
    }
    editor.transact(tr => {
      tr.setSelection(saved.selection)
      editor.insertInlineContent([{ type: 'link', href: url.href, content: [{ type: 'text', text: label.trim(), styles: {} }] }])
    })
    requestAnimationFrame(() => editor.focus())
  }
  function keepPastedLink() {
    if (bookmark?.pasted) insertExternalLink(bookmark.url, bookmark.url)
    else setBookmark(undefined)
  }
  function insertPageReference(target: Page) {
    editor.insertInlineContent([{ type: 'listvaPageLink', props: { pageId: target.id, keepInline: true, blockId: '' },
      content: [{ type: 'text', text: titleOf(target), styles: {} }] }, ' '])
  }
  const empty = page.blocks.every(block => (!block.type || block.type === 'paragraph') && !block.children?.length
    && (typeof block.content === 'string' ? !block.content.trim() : (!block.content || (Array.isArray(block.content) && !block.content.length))))
  return <PageBlocks.Provider value={{ publicView, readOnly, scope, chooseEmoji: readOnly ? undefined : setEmojiAt, sharedChecks, pageHref, openPage, renderDatabase, renderPageLink, getPage, updateIcon, createReference: !readOnly && linkablePages?.length ? createReference : undefined, createAi: !readOnly && !publicView && hasChatGPT() ? () => openAi() : undefined }}>
    <BlockNoteView className="notes-editor" editor={editor} theme={theme} editable={!readOnly} slashMenu={false} emojiPicker={false} sideMenu={false} formattingToolbar={false} onKeyDownCapture={handleContainerEnter} onPasteCapture={event => {
      if (readOnly || event.defaultPrevented || !editor.prosemirrorState.selection.empty ||
        !(event.target instanceof Element) || !event.target.closest('.bn-editor') ||
        event.target.closest('input,textarea,[contenteditable=false]:not(.bn-block-content)')) return
      const plain = event.clipboardData.getData('text/plain').trim()
      const html = event.clipboardData.getData('text/html')
      if (event.clipboardData.files.length || html.includes('data-inlife-synced=') ||
        event.clipboardData.types.includes('blocknote/html') || !/^https?:\/\/[^\s]+$/i.test(plain) || !bookmarkUrl(plain)) return
      const { block } = editor.getTextCursorPosition()
      if (block.type === 'codeBlock') return
      event.preventDefault()
      event.stopPropagation()
      const reference = pageHref && getPage && resolveBlockReference(plain, getPage, pageHref)
      if (reference) {
        const { doc, selection } = editor.prosemirrorState
        setBlockReference({ ...reference, url: plain, doc, selection })
      } else {
        const { doc, selection } = editor.prosemirrorState
        setBookmark({ id: block.id, url: plain, pasted: true, doc, selection })
      }
    }} onChange={() => {
      if (!readOnly && matchMedia('(max-width: 680px)').matches) requestAnimationFrame(() => {
        const selection = window.getSelection()
        const root = editor.domElement
        if (!selection?.rangeCount || !selection.isCollapsed || !root?.contains(selection.anchorNode)) return
        const rect = selection.getRangeAt(0).getBoundingClientRect()
        const viewport = window.visualViewport
        const bottom = viewport ? viewport.offsetTop + viewport.height : window.innerHeight
        if (rect.height && rect.bottom > bottom - 20) {
          const pane = root.closest('.side-pane-scroll, .app-shell[data-native-chrome] .workspace-page-scroll, .main-shell')
          const delta = rect.bottom - bottom + 32
          if (pane && pane.scrollHeight > pane.clientHeight && /auto|scroll/.test(getComputedStyle(pane).overflowY)) pane.scrollBy(0, delta)
          else window.scrollBy(0, delta)
        }
      })
      if (readOnly || replacing.current) return
      const blocks = editor.document
      applied.current = blocks
      onChange(blocks)
    }}>
      {!readOnly && <FormattingToolbarController formattingToolbar={EditorFormattingToolbar}/>}
      {!readOnly && <EditorBlockControls page={page} onMobileSelection={onMobileSelection} clearMobileSelection={clearMobileSelection} destinations={destinations} sendToPage={sendToPage} toSubpage={toSubpage} onError={onError} saveComment={saveComment} exportBlocks={exportBlocks} openAiBlocks={!publicView && hasChatGPT() ? openAiBlocks : undefined} editSource={setAssetAt} editMediaSize={setSizeAt} persistIds={() => onChange(editor.document)} />}
      {!readOnly && <SuggestionMenuController triggerCharacter="/" getItems={async query => {
        const items = getDefaultReactSlashMenuItems(editor).filter(item => !('key' in item && (item.key === 'heading_5' || item.key === 'heading_6' || item.key === 'emoji')))
        items.push({ title: 'Сворачиваемый заголовок 4', aliases: ['heading 4', 'раскрываемый заголовок', 'toggle'],
          onItemClick: () => insertOrUpdateBlockForSlashMenu(editor, { type: 'heading', props: { level: 4, isToggleable: true } }) })
        const groups = [
          ['Текст', ['paragraph', 'heading', 'heading_2', 'heading_3', 'heading_4', 'quote', 'callout', 'divider']],
          ['Списки', ['bullet_list', 'numbered_list', 'check_list', 'toggle_list', 'toggle_heading', 'toggle_heading_2', 'toggle_heading_3', 'toggle_heading_4']],
          [group, ['subpage', 'pageLink', 'database', 'linkedDatabase', 'table']],
          ['Медиа и файлы', ['image', 'video', 'audio', 'file', 'bookmark']],
          ['Интеграции', ['googleDrive', 'googleCalendar', 'figma', 'spotify', 'onedrive', 'codepen', 'miro']],
          ['Дополнительно', ['synced', 'code_block', 'htmlWidget', 'formula', 'mindMap', 'emoji']],
        ] as const
        const menuKeys = new Map<string, { group: string; rank: number }>()
        groups.forEach(([label, keys], index) => keys.forEach((key, rank) =>
          menuKeys.set(key, { group: label, rank: index * 100 + rank })))
        items.push({ title: 'Акцентный блок', group: 'Основные блоки',
          aliases: ['callout', 'выноска', 'заметка'], onItemClick: () => {
            const callout = insertOrUpdateBlockForSlashMenu(editor, { type: 'listvaCallout', children: [{ type: 'paragraph' }] })
            if (callout.children[0]) { editor.setTextCursorPosition(callout.children[0]); editor.focus() }
          } })
        items.push({ title: 'Формула LaTeX', group: 'Основные блоки', aliases: ['latex','math','формула'],
          onItemClick: () => { const block=insertOrUpdateBlockForSlashMenu(editor,{ type:'listvaFormula' }); editor.setTextCursorPosition(block) } },
          { title: 'Интеллект-карта', group: 'Основные блоки', aliases: ['mind map','карта'],
          onItemClick: () => insertOrUpdateBlockForSlashMenu(editor,{type:'listvaMindMap',children:[{type:'paragraph'}]}) })
        items.push({ title: 'HTML-виджет', aliases: ['html', 'javascript', 'css', 'виджет', 'код'],
          onItemClick: () => insertOrUpdateBlockForSlashMenu(editor, { type: 'listvaHtmlWidget' }) })
        if (createSubpage) items.push({ title: 'Подстраница', group, aliases: ['page', 'страница'],
          onItemClick: () => insertOrUpdateBlockForSlashMenu(editor, { type: 'listvaSubpage', props: { pageId: createSubpage() } }) })
        if (createDatabase) items.push({ title: 'База данных', group, aliases: ['database', 'база'],
          onItemClick: () => insertOrUpdateBlockForSlashMenu(editor, { type: 'listvaDatabase', props: { databaseId: createDatabase() } }) })
        if (linkablePages?.length) items.push({ title: 'Ссылка на страницу', group, aliases: ['link', 'ссылка'],
          onItemClick: () => setLinkAt(editor.getTextCursorPosition().block.id) })
        if (chooseDatabase) items.push({ title: 'Вставить существующую базу', group, aliases: ['database', 'база', 'ссылка'],
          onItemClick: () => {
            const target = editor.getTextCursorPosition().block.id
            chooseDatabase(databaseId => {
              if (editor.getBlock(target)) editor.setTextCursorPosition(target)
              insertOrUpdateBlockForSlashMenu(editor, { type: 'listvaDatabase', props: { databaseId } })
            })
          } })
        items.push({ title: 'Веб-закладка', aliases: ['bookmark', 'web', 'закладка', 'сайт'],
          onItemClick: () => {
            const { doc, selection } = editor.prosemirrorState
            setBookmark({ id: editor.getTextCursorPosition().block.id, url: '', doc, selection })
          } })
        let ancestor = editor.getParentBlock(editor.getTextCursorPosition().block)
        while (ancestor && ancestor.type !== 'listvaSynced') ancestor = editor.getParentBlock(ancestor)
        if (!ancestor) items.push({ title: 'Синхро-блок', aliases: ['synced', 'sync', 'синхронизация', 'синхроблок'],
          onItemClick: () => {
            const block = insertOrUpdateBlockForSlashMenu(editor, { type: 'listvaSynced', props: { syncId: crypto.randomUUID() },
              children: [{ type: 'paragraph' }] })
            if (block.children[0]) { editor.setTextCursorPosition(block.children[0]); editor.focus() }
          } })
        items.push({ title: 'Google Диск', group: 'Интеграции', aliases: ['drive','google docs','гугл диск','документ'],
          onItemClick: () => setDriveAt(editor.getTextCursorPosition().block.id) })
        items.push({ title: 'Google Календарь', group: 'Интеграции', aliases: ['calendar','гугл календарь'],
          onItemClick: () => setCalendarAt(editor.getTextCursorPosition().block.id) })
        items.push({ title: 'Figma', group: 'Интеграции', aliases: ['figma', 'figjam', 'фигма', 'макет', 'прототип'],
          onItemClick: () => setLiveAt({ id: editor.getTextCursorPosition().block.id, service: 'figma' }) },
        { title: 'Spotify', group: 'Интеграции', aliases: ['spotify', 'спотифай', 'музыка', 'подкаст'],
          onItemClick: () => setLiveAt({ id: editor.getTextCursorPosition().block.id, service: 'spotify' }) },
        { title: 'OneDrive', group: 'Интеграции', aliases: ['onedrive', 'онедрайв', 'microsoft', 'документ'],
          onItemClick: () => setLiveAt({ id: editor.getTextCursorPosition().block.id, service: 'onedrive' }) },
        { title: 'CodePen', aliases: ['codepen', 'html', 'css', 'js', 'код'],
          onItemClick: () => setLiveAt({ id: editor.getTextCursorPosition().block.id, service: 'codepen' }) },
        { title: 'Miro', aliases: ['miro', 'доска', 'схема'],
          onItemClick: () => setLiveAt({ id: editor.getTextCursorPosition().block.id, service: 'miro' }) })
        items.push({ title: 'Эмодзи', aliases: ['emoji', 'смайлик', 'эмодзи'],
          onItemClick: () => setEmojiAt(editor.getTextCursorPosition().block.id) })
        const customKeys: Record<string, string> = {
          'HTML-виджет': 'htmlWidget',
          'Эмодзи': 'emoji',
          'Сворачиваемый заголовок 4': 'toggle_heading_4', 'Акцентный блок': 'callout', 'Формула LaTeX': 'formula', 'Интеллект-карта': 'mindMap',
          'Синхро-блок': 'synced', 'Веб-закладка': 'bookmark', 'Подстраница': 'subpage', 'Ссылка на страницу': 'pageLink', 'База данных': 'database',
          'Вставить существующую базу': 'linkedDatabase', 'Google Диск': 'googleDrive', 'Google Календарь': 'googleCalendar', Figma: 'figma', Spotify: 'spotify', OneDrive: 'onedrive', CodePen: 'codepen', Miro: 'miro',
        }
        const ordered = items.map(item => {
          const key = 'key' in item && typeof item.key === 'string' ? item.key : customKeys[item.title]
          const order = menuKeys.get(key)
          return { ...item, title: key === 'paragraph' ? 'Абзац' : item.title, subtext: undefined, icon: <BlockTypeIcon name={key}/>, blockTypeKey: key, group: order?.group ?? 'Дополнительно', rank: order?.rank ?? 999 }
        }).sort((a, b) => a.rank - b.rank)
        return filterSuggestionItems(ordered, query).map(item => ({ ...item, title: blockTypeLabel(item.blockTypeKey, item.title) }))
      }} />}
      {!readOnly && !!linkablePages?.length && <SuggestionMenuController triggerCharacter="@" shouldOpen={({ selection }) => {
        const { parent, parentOffset } = selection.$from
        const preceding = parent.textBetween(Math.max(0, parentOffset - 1), parentOffset)
        return !/[\p{L}\p{N}_.+-]/u.test(preceding)
      }} getItems={async query => {
        const needle = normalizeSearch(query.trim())
        const prefix: Page[] = []
        const other: Page[] = []
        for (const target of linkablePages) {
          const label = normalizeSearch(titleOf(target))
          if (label.startsWith(needle)) {
            prefix.push(target)
            if (prefix.length === 24) break
          } else if (other.length < 24 && label.includes(needle)) other.push(target)
        }
        return [...prefix, ...other].slice(0, 24).map(target => {
          const label = titleOf(target)
          const Icon = itemIcon(target.icon)
          return { title: label, icon: <Icon size={16} aria-hidden="true"/>,
            onItemClick: () => insertPageReference(target) }
        })
      }} />}
    </BlockNoteView>
      {empty && (createSubpage || createDatabase || linkablePages?.length) ? <section className="page-starter" aria-label="Начать страницу">
        <div className="starter-actions">
          {createSubpage && <button type="button" onClick={() => {
            editor.setTextCursorPosition(editor.document[0])
            insertOrUpdateBlockForSlashMenu(editor, { type: 'listvaSubpage', props: { pageId: createSubpage() } })
          }}><FilePlus size={16} /> Подстраница</button>}
          {!!linkablePages?.length && <button type="button" onClick={() => setLinkAt(editor.document[0].id)}>
            <Link2 size={16} /> Ссылка на страницу</button>}
        </div>
        {createDatabase && <div className="starter-databases"><span>База данных</span>
          <div className="starter-actions">{(['table', 'board', 'calendar', 'list', 'gallery', 'timeline'] as const).map(kind => {
            const { name, icon: Icon } = layouts[kind]
            return <button type="button" key={kind} onClick={() => {
              editor.setTextCursorPosition(editor.document[0])
              insertOrUpdateBlockForSlashMenu(editor, { type: 'listvaDatabase', props: { databaseId: createDatabase(kind) } })
            }}><Icon size={16} /> {name}</button>
          })}</div>
        </div>}
      </section> : null}
      {aiAt && <ChatGPTDialog selected={aiAt.selected} blockCount={aiAt.blockIds?.length} context={aiAt.text} close={()=>setAiAt(undefined)} configure={openAiSettings} append={text=>applyAi(text,false)} replace={aiAt.replace ? text=>applyAi(text,true) : undefined}/>}
      {blockReference && <DismissibleDialog ref={referenceDialog} className="cloud-dialog bookmark-dialog" aria-label="Ссылка на блок"
        onCancel={event => { event.preventDefault(); insertBlockReference(false) }}>
        <form onSubmit={event => { event.preventDefault(); insertBlockReference(true) }}>
          <div className="dialog-heading"><h2>Ссылка на блок</h2></div>
          <label>Текст ссылки<input autoFocus value={blockReference.label} maxLength={180}
            onChange={event => setBlockReference({ ...blockReference, label: event.target.value })}/></label>
          <label>Адрес<input readOnly value={blockReference.url}/></label>
          <div className="bookmark-actions">
            <button type="button" className="button ghost small" onClick={() => insertBlockReference(false)}>Оставить URL</button>
            <button type="submit" className="button primary small">Вставить название</button>
          </div>
        </form>
      </DismissibleDialog>}
      {bookmark && <BookmarkDialog value={{ ...emptyBookmark, url: bookmark.url }} pasted={bookmark.pasted}
        close={keepPastedLink} keepLink={keepPastedLink} saveInline={insertExternalLink} save={props => {
          const target = editor.getBlock(bookmark.id)
          setBookmark(undefined)
          if (!target) return
          editor.setTextCursorPosition(target, 'end')
          insertOrUpdateBlockForSlashMenu(editor, { type: 'listvaBookmark', props })
          editor.focus()
        }} />}
      {emojiAt && <EmojiCatalogDialog value={existingEmoji?.type === 'listvaEmoji' ? existingEmoji.props.emoji : undefined} close={() => setEmojiAt(undefined)} select={emoji => {
        const target = editor.getBlock(emojiAt)
        setEmojiAt(undefined)
        if (!target) return
        if (target.type === 'listvaEmoji') editor.updateBlock(target, { props: { emoji } })
        else {
          editor.setTextCursorPosition(target, 'end')
          insertOrUpdateBlockForSlashMenu(editor, { type: 'listvaEmoji', props: { emoji } })
        }
        editor.focus()
      }}/>}
      {liveAt && <MediaSourceDialog kind="embed" service={liveAt.service} url="" close={() => setLiveAt(undefined)}
        save={(url, name) => {
          const target = editor.getBlock(liveAt.id)
          setLiveAt(undefined)
          if (!target) return
          editor.setTextCursorPosition(target, 'end')
          insertOrUpdateBlockForSlashMenu(editor, { type: 'listvaLiveEmbed', props: { service: liveAt.service, url, name: name ?? '' } })
        }}/>}
      {selectedAsset?.type === 'listvaLiveEmbed' && isLiveService(selectedAsset.props.service) &&
        <MediaSourceDialog kind="embed" service={selectedAsset.props.service} url={selectedAsset.props.url} name={selectedAsset.props.name}
          close={() => setAssetAt(undefined)} save={(url, name) => {
            editor.updateBlock(selectedAsset.id, { props: { url, name: name ?? '' } })
            setAssetAt(undefined)
          }}/>}
      {selectedAsset && (selectedAsset.type === 'image' || selectedAsset.type === 'video' || selectedAsset.type === 'audio' || selectedAsset.type === 'file') &&
        <MediaSourceDialog kind={selectedAsset.type} url={selectedAsset.props.url} close={() => setAssetAt(undefined)}
          upload={file => uploadFile(scope, file)} save={(url, name) => {
            const current = editor.getBlock(selectedAsset.id)
            if (current?.type === selectedAsset.type) editor.updateBlock(current, { props: { url, ...(name ? { name } : {}) } })
            setAssetAt(undefined)
          }}/>}
      {sizing && (sizing.type === 'image' || sizing.type === 'video') && <MediaSizeDialog width={sizing.props.previewWidth}
        close={() => setSizeAt(undefined)} save={previewWidth => {
          editor.updateBlock(sizing.id, { props: { previewWidth: previewWidth || undefined, showPreview: true } })
          setSizeAt(undefined)
        }}/>}
      {calendarAt && <CalendarLinkDialog file={{ url: '', name: '' }} close={() => setCalendarAt(null)} choose={file => {
        const source = editor.getBlock(calendarAt)
        setCalendarAt(null)
        if (!source) return
        editor.setTextCursorPosition(source, 'end')
        insertOrUpdateBlockForSlashMenu(editor, { type: 'listvaCalendar', props: file })
      }}/>}
      {driveAt && <DriveFileDialog file={{ url: '', name: '', mimeType: '' }} scope={scope}
        close={() => setDriveAt(null)} choose={file => {
          const source = editor.getBlock(driveAt)
          setDriveAt(null)
          if (!source) return
          editor.setTextCursorPosition(source, 'end')
          insertOrUpdateBlockForSlashMenu(editor, { type: 'listvaDrive', props: file })
        }}/>}
      {referenceAt && linkablePages && <PageLinkPicker inlineOnly initialQuery={referenceAt.query} pages={linkablePages}
        close={() => { setReferenceAt(undefined); requestAnimationFrame(() => editor.focus()) }}
        choose={target => {
          const saved = referenceAt
          setReferenceAt(undefined)
          if (editor.prosemirrorState.doc !== saved.doc) {
            onError('Текст изменился. Выделите его снова.')
            return
          }
          editor.transact(tr => {
            tr.setSelection(saved.selection)
            editor.insertInlineContent([{ type: 'listvaPageLink', props: { pageId: target.id, keepInline: true, blockId: '' },
              content: [{ type: 'text', text: titleOf(target), styles: {} }] }])
          })
          requestAnimationFrame(() => editor.focus())
        }}/>}
      {linkAt && linkablePages && <PageLinkPicker pages={linkablePages} close={() => setLinkAt(null)} choose={(target, format) => {
        const source = editor.getBlock(linkAt)
        if (!source) return
        setLinkAt(null)
        editor.setTextCursorPosition(source, 'end')
        if (format === 'inline') {
          insertPageReference(target)
        } else {
          insertOrUpdateBlockForSlashMenu(editor, { type: 'listvaSubpage', props: { pageId: target.id, appearance: format } })
        }
        editor.focus()
      }} />}
  </PageBlocks.Provider>
}
