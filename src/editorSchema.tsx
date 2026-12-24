import { Plugin } from 'prosemirror-state'
import { createExtension } from '@blocknote/core'
import { blockReferenceUrl, blockPath, resolveBlockReference } from './blockReferences'
import { DismissibleDialog } from './DismissibleDialog'
import { visitBlockPageLinks } from './backlinks'
import { bindAnchoredPopover } from './useAnchoredPopover'
import { bookmarkUrl, previewImage, WebBookmark } from './WebBookmark'
import { AttachmentPlayback, LiveEmbed, LinkedVideo } from './EmbeddedMedia'
import { portableColumnProps } from './columnWidths'
import { ColumnBoundaries } from './ColumnBoundaries'
import { EmojiArtwork } from './EmojiCatalog'
import { standaloneEmoji } from './emoji'
import { isLiveService, liveServices, liveServiceLink, providerVideo } from './embeddedSources'
import { codeBlockOptions } from '@blocknote/code-block'
import { createCodeBlock, createCodeBlockSpec, createHeadingBlockSpec, createImageBlockConfig, createVideoBlockConfig, createAudioBlockConfig, defaultProps, imageParse, videoParse, audioParse } from '@blocknote/core'
import { DriveDocument } from './DriveDocument'
import { calendarLink, GoogleCalendar } from './GoogleCalendar'
import { driveLink } from './driveLink'
import { IconPicker, itemIcon } from './IconPicker'
import { MindMap } from './MindMap'
import { HtmlWidget } from './HtmlWidget'
import { htmlWidgetHeight, htmlWidgetWidth, MAX_HTML_WIDGET_LENGTH } from './htmlWidgetPolicy'
import type { NoteEditor } from './useBlockRange'
import { titleOf, type Page } from './model'
import { BlockNoteSchema, type PartialBlock } from '@blocknote/core'
import { createReactBlockSpec, createReactInlineContentSpec, useEditorState, FileBlockWrapper, ResizableFileBlockWrapper, ImageToExternalHTML, VideoBlock, VideoToExternalHTML, AudioBlock, AudioToExternalHTML } from '@blocknote/react'
import { FileText, Link2, Pencil, Image, Table2, Video, Volume2 } from 'lucide-react'
import { ImageAsset } from './PageMedia'
import { createContext, lazy, Suspense, useContext, useEffect, useRef, useState, type ComponentProps, type ReactNode } from 'react'

export type PageLinkStyle = { appearance: string; showIcon: boolean; showCover: boolean; label?: string; description?: string; cardColor?: string; coverLayout?: string; dimCover?: boolean }

export const PageBlocks = createContext<{
  publicView?: boolean
  readOnly?: boolean
  scope?: string
  chooseEmoji?: (id: string) => void
  createReference?: () => void
  createAi?: () => void
  sharedChecks?: { values: Record<string, boolean>; change: (id: string, value: boolean) => void }
  pageHref?: (id: string) => string
  openPage?: (id: string, blockId?: string) => void
  getPage?: (id: string) => Page | undefined
  updateIcon?: (id: string, icon: string) => void
  renderDatabase?: (id: string) => ReactNode
  renderPageLink?: (id: string, style: PageLinkStyle, change?: (props: Partial<PageLinkStyle>) => void) => ReactNode
}>({})

const driveBlock = createReactBlockSpec({
  type: 'listvaDrive', content: 'none',
  propSchema: { url: { default: '' }, name: { default: '' }, mimeType: { default: '' }, width: { default: 0 }, height: { default: 460 } },
}, {
  render: ({ block, editor }) => {
    const { readOnly, publicView, scope } = useContext(PageBlocks)
    return <DriveDocument file={block.props} readOnly={!!readOnly} publicView={!!publicView} scope={scope ?? 'local'}
      update={props => editor.updateBlock(block, { props })}/>
  },
  toExternalHTML: ({ block }) => {
    const link = driveLink(block.props.url)
    return <div data-inlife-drive={link?.original ?? ''} data-name={block.props.name} data-mime={block.props.mimeType}
      data-drive-width={block.props.width} data-drive-height={block.props.height}>
      {link ? <a href={link.original}>{block.props.name || 'Документ Google Диска'}</a> : 'Google Диск'}
    </div>
  },
  parse: element => {
    const link = driveLink(element.dataset.inlifeDrive ?? '')
    if (!link) return
    return { url: link.original, name: (element.dataset.name ?? '').slice(0, 150), mimeType: element.dataset.mime || link.mimeType,
      width: Math.max(0, Math.min(2560, Number(element.dataset.driveWidth) || 0)),
      height: Math.max(220, Math.min(1200, Number(element.dataset.driveHeight) || 460)) }
  },
})

const calendarBlock = createReactBlockSpec({
  type: 'listvaCalendar', content: 'none', propSchema: { url: { default: '' }, name: { default: '' } },
}, {
  render: ({ block, editor }) => {
    const { readOnly, publicView } = useContext(PageBlocks)
    return <GoogleCalendar file={block.props} readOnly={!!readOnly} publicView={!!publicView}
      update={props => editor.updateBlock(block, { props })}/>
  },
  toExternalHTML: ({ block }) => {
    const url = calendarLink(block.props.url)?.href
    return <div data-inlife-calendar={url ?? ''} data-name={block.props.name}>
      {url ? <a href={url}>{block.props.name || 'Google Календарь'}</a> : 'Google Календарь'}
    </div>
  },
  parse: element => {
    const url = calendarLink(element.dataset.inlifeCalendar ?? '')?.href
    return url ? { url, name: (element.dataset.name ?? '').slice(0, 150) } : undefined
  },
})

const imageBlock = createReactBlockSpec(createImageBlockConfig, config => ({
  meta: { fileBlockAccept: ['image/*'] },
  runsBefore: ['file'],
  parse: imageParse(config),
  render: props => {
    const { scope } = useContext(PageBlocks)
    // BlockNote also uses this file wrapper for image props at runtime.
    const wrapper = props as unknown as Omit<ComponentProps<typeof ResizableFileBlockWrapper>, 'buttonIcon' | 'children'>
    return <ResizableFileBlockWrapper {...wrapper} buttonIcon={<Image size={24} aria-hidden="true" />}>
      {props.block.props.url && <ImageAsset source={props.block.props.url} scope={scope}
        className="bn-visual-media" alt={props.block.props.name} width={props.block.props.previewWidth || undefined} />}
    </ResizableFileBlockWrapper>
  },
  toExternalHTML: ImageToExternalHTML,
}))

const managedAttachment = (url: string) => /^listva-(file|chunks):/.test(url)

const audioBlock = createReactBlockSpec(createAudioBlockConfig, config => ({
  meta: { fileBlockAccept: ['audio/*'] },
  runsBefore: ['file'],
  parse: audioParse(config),
  render: props => {
    const { scope } = useContext(PageBlocks)
    const { url, name } = props.block.props
    if (!scope || !managedAttachment(url)) return <AudioBlock {...props}/>
    const wrapper = props as unknown as Omit<ComponentProps<typeof FileBlockWrapper>, 'buttonIcon' | 'children'>
    return <FileBlockWrapper {...wrapper} buttonIcon={<Volume2 size={24} aria-hidden="true"/>}>
      <AttachmentPlayback scope={scope} source={url} kind="audio" name={name}/>
    </FileBlockWrapper>
  },
  toExternalHTML: AudioToExternalHTML,
}))

const videoBlock = createReactBlockSpec(createVideoBlockConfig, config => ({
  meta: { fileBlockAccept: ['video/*'] },
  runsBefore: ['file'],
  parse: element => {
    const url = element.dataset.inlifeVideo
    return url && providerVideo(url) ? { url, name: element.dataset.name ?? '', caption: element.dataset.caption ?? '',
      previewWidth: Number(element.dataset.width) || undefined, showPreview: element.dataset.preview !== 'false' } : videoParse(config)(element)
  },
  render: props => {
    const { readOnly, publicView, scope } = useContext(PageBlocks)
    const { url, name, previewWidth } = props.block.props
    if (scope && managedAttachment(url)) {
      const wrapper = props as unknown as Omit<ComponentProps<typeof ResizableFileBlockWrapper>, 'buttonIcon' | 'children'>
      return <ResizableFileBlockWrapper {...wrapper} buttonIcon={<Video size={24} aria-hidden="true"/>}>
        <AttachmentPlayback scope={scope} source={url} kind="video" width={previewWidth} name={name}/>
      </ResizableFileBlockWrapper>
    }
    const source = providerVideo(url)
    return source ? <LinkedVideo source={source} original={props.block.props.url} caption={props.block.props.caption}
      name={props.block.props.name} width={props.block.props.previewWidth ?? 0} showPreview={props.block.props.showPreview}
      readOnly={!!readOnly && (!publicView || source.privateLink)}
      resize={readOnly ? undefined : previewWidth => props.editor.updateBlock(props.block, { props: { previewWidth } })}/>
      : <VideoBlock {...props}/>
  },
  toExternalHTML: props => {
    const { url, name, caption, previewWidth, showPreview } = props.block.props
    return providerVideo(url) ? <div data-inlife-video={url} data-name={name} data-caption={caption}
      data-width={previewWidth} data-preview={String(showPreview)}><a href={url}>{name || url}</a></div>
      : <VideoToExternalHTML {...props}/>
  },
}))

const liveEmbedBlock = createReactBlockSpec({
  type: 'listvaLiveEmbed', content: 'none',
  propSchema: { service: { default: 'figma' }, url: { default: '' }, name: { default: '' } },
}, {
  render: ({ block }) => {
    const { readOnly, publicView } = useContext(PageBlocks)
    const { service, url, name } = block.props
    if (!isLiveService(service)) return null
    if (publicView && service !== 'spotify') return <p>Файл {liveServices[service].name} доступен в рабочем пространстве.</p>
    return <LiveEmbed service={service} url={url} name={name} readOnly={!!readOnly && !publicView}/>
  },
  toExternalHTML: ({ block }) => {
    const { service, url, name } = block.props
    const link = liveServiceLink(service, url)
    return <div data-inlife-live={service} data-url={link?.original ?? ''} data-name={name}>
      {link && <a href={link.original}>{name || service}</a>}
    </div>
  },
  parse: element => {
    const service = element.dataset.inlifeLive ?? ''
    const link = liveServiceLink(service, element.dataset.url ?? '')
    return link ? { service, url: link.original, name: (element.dataset.name ?? '').slice(0, 120) } : undefined
  },
})

const htmlWidgetBlock = createReactBlockSpec({
  type: 'listvaHtmlWidget', content: 'none',
  propSchema: { html: { default: '' }, height: { default: 320 }, width: { default: 0 } },
}, {
  render: ({ block, editor }) => {
    const { publicView, readOnly } = useContext(PageBlocks)
    return <HtmlWidget value={block.props} publicView={publicView} readOnly={readOnly}
      update={props => editor.updateBlock(block, { props })}/>
  },
  toExternalHTML: ({ block }) => <div data-inlife-html-widget="" data-widget-height={block.props.height} data-widget-width={block.props.width}>
    <pre>{block.props.html}</pre>
  </div>,
  parse: element => {
    if (!element.hasAttribute('data-inlife-html-widget')) return
    const html = element.textContent ?? ''
    if (html.length > MAX_HTML_WIDGET_LENGTH) return
    return { html, height: htmlWidgetHeight(Number(element.dataset.widgetHeight || 320)),
      width: htmlWidgetWidth(Number(element.dataset.widgetWidth || 0)) }
  },
})

const bookmarkBlock = createReactBlockSpec({
  type: 'listvaBookmark', content: 'none',
  propSchema: { url: { default: '' }, title: { default: '' }, description: { default: '' }, image: { default: '' }, style: { default: 'wide' } },
}, {
  render: ({ block, editor }) => {
    const { readOnly } = useContext(PageBlocks)
    return <WebBookmark value={block.props} readOnly={!!readOnly} update={props => editor.updateBlock(block, { props })}/>
  },
  toExternalHTML: ({ block }) => {
    const { url, title, description, image, style } = block.props
    return <div data-inlife-bookmark={url} data-title={title} data-description={description} data-image={image} data-style={style}>
      <a href={bookmarkUrl(url)?.href}>{title || url}</a>
    </div>
  },
  parse: element => {
    const url = bookmarkUrl(element.dataset.inlifeBookmark ?? '')
    if (!url) return
    return { url: url.href, title: (element.dataset.title ?? '').slice(0, 180),
      description: (element.dataset.description ?? '').slice(0, 320), image: previewImage(element.dataset.image ?? ''),
      style: element.dataset.style === 'card' ? 'card' : 'wide' }
  },
})

const syncedBlock = createReactBlockSpec({
  type: 'listvaSynced', content: 'none', propSchema: { syncId: { default: '' } },
}, {
  render: () => <div className="synced-header" contentEditable={false} aria-hidden="true"/>,
  toExternalHTML: ({ block }) => <div data-inlife-synced={block.props.syncId}>Синхро-блок</div>,
  parse: element => /^[0-9a-f-]{36}$/i.test(element.dataset.inlifeSynced ?? '') ? { syncId: element.dataset.inlifeSynced! } : undefined,
})

const databaseBlock = createReactBlockSpec({
  type: 'listvaDatabase', propSchema: { databaseId: { default: '' } }, content: 'none',
}, {
  render: ({ block }) => {
    const { renderDatabase } = useContext(PageBlocks)
    const container = useRef<HTMLDivElement>(null)
    useEffect(() => {
      const element = container.current
      if (!element) return
      const keepControlFocus = (event: MouseEvent) => {
        event.stopPropagation()
      }
      element.addEventListener('mousedown', keepControlFocus)
      return () => element.removeEventListener('mousedown', keepControlFocus)
    }, [])
    return <div ref={container} className="embedded-database" contentEditable={false}>
      {renderDatabase?.(block.props.databaseId) ?? <span><Table2 size={16} aria-hidden="true" /> База данных</span>}
    </div>
  },
  meta: { selectable: false },
  toExternalHTML: ({ block }) => <div data-listva-database={block.props.databaseId}>База данных</div>,
  parse: element => element.dataset.listvaDatabase ? { databaseId: element.dataset.listvaDatabase } : undefined,
})

const subpageBlock = createReactBlockSpec({
  type: 'listvaSubpage', propSchema: { pageId: { default: '' }, appearance: { default: 'row' },
    showIcon: { default: true }, showCover: { default: true }, label: { default: '' }, description: { default: '' },
    cardColor: { default: 'default' }, coverLayout: { default: 'split' }, dimCover: { default: false } }, content: 'none',
}, {
  render: ({ block, editor }) => {
    const { renderPageLink, readOnly } = useContext(PageBlocks)
    return <div className="page-link-block-wrapper" contentEditable={false}>{renderPageLink?.(block.props.pageId, block.props,
      readOnly ? undefined : props => editor.updateBlock(block, { props }))
      ?? <a href={'#' + block.props.pageId} className="child-page"><FileText size={16} aria-hidden="true" /> Подстраница</a>}</div>
  },
  toExternalHTML: ({ block }) => <div data-listva-page-block={block.props.pageId} data-page-link-format={block.props.appearance}
    data-page-link-icon={String(block.props.showIcon)} data-page-link-cover={String(block.props.showCover)} data-page-link-label={block.props.label} data-page-link-description={block.props.description} data-page-link-color={block.props.cardColor}
    data-page-link-layout={block.props.coverLayout} data-page-link-dim={String(block.props.dimCover)}>
    <a href={'#' + block.props.pageId}>{block.props.label || 'Страница'}</a></div>,
  parse: element => element.dataset.listvaPageBlock ? { pageId: element.dataset.listvaPageBlock,
    appearance: element.dataset.pageLinkFormat || 'row', showIcon: element.dataset.pageLinkIcon !== 'false',
    showCover: element.dataset.pageLinkCover !== 'false', label: element.dataset.pageLinkLabel ?? '',
    description: element.dataset.pageLinkDescription ?? '', cardColor: element.dataset.pageLinkColor ?? 'default',
    coverLayout: element.dataset.pageLinkLayout ?? 'split', dimCover: element.dataset.pageLinkDim === 'true' } : undefined,
})

const inlineEmoji = createReactInlineContentSpec({
  type: 'listvaInlineEmoji', propSchema: { emoji: { default: '😀' } }, content: 'none',
}, {
  render: ({ inlineContent }) => <EmojiArtwork emoji={inlineContent.props.emoji} />,
  toExternalHTML: ({ inlineContent }) => <span data-inlife-inline-emoji={inlineContent.props.emoji}>{inlineContent.props.emoji}</span>,
  parse: element => {
    const emoji = standaloneEmoji(element.dataset.inlifeInlineEmoji)
    return emoji ? { emoji } : undefined
  },
})

const pageLink = createReactInlineContentSpec({
  type: 'listvaPageLink', propSchema: { pageId: { default: '' }, keepInline: { default: false }, blockId: { default: '' } }, content: 'styled',
}, {
  render: ({ inlineContent, contentRef, updateInlineContent }) => {
    const { getPage, updateIcon, pageHref, openPage, readOnly } = useContext(PageBlocks)
    const page = getPage?.(inlineContent.props.pageId)
    const blockId = inlineContent.props.blockId
    const Icon = blockId ? Link2 : itemIcon(page?.icon)
    const [draft, setDraft] = useState<{ label: string; url: string }>()
    const [error, setError] = useState('')
    const dialog = useRef<HTMLDialogElement>(null)
    useEffect(() => { if (draft && !dialog.current?.open) dialog.current?.showModal() }, [!!draft])
    const unavailable = !inlineContent.props.pageId || !!(getPage && (!page || blockId && !blockPath(page.blocks, blockId)))
    const href = blockId ? blockReferenceUrl(pageHref?.(inlineContent.props.pageId) ?? '#' + encodeURIComponent(inlineContent.props.pageId), blockId) : pageHref?.(inlineContent.props.pageId) ?? '#' + inlineContent.props.pageId
    return <span className={'inline-page-reference' + (unavailable ? ' deleted-page-reference' : '')}
      title={unavailable ? blockId ? 'Блок недоступен' : 'Страница недоступна' : undefined}>
      <span contentEditable={false} onMouseDown={event => event.stopPropagation()}>
        {!unavailable && !blockId && page?.icon && updateIcon ? <IconPicker value={page.icon} fallback="file" className="inline-page-icon" size={16}
          label={'Изменить иконку страницы «' + titleOf(page) + '»'} onChange={icon => updateIcon(page.id, icon)} /> : <Icon size={16} aria-hidden="true"/>}
      </span>
      {unavailable ? <span ref={contentRef}/> : <a href={href} ref={contentRef} title={blockId ? 'Перейти к блоку' : 'Перейти на страницу'} onClick={event => {
        event.stopPropagation()
        if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey ||
          (event.detail > 0 && window.getSelection()?.isCollapsed === false)) return
        event.preventDefault()
        if (openPage) openPage(inlineContent.props.pageId, blockId || undefined)
        else if (blockId) window.location.href = event.currentTarget.href
        else window.location.hash = inlineContent.props.pageId
      }} />}
      {blockId && !readOnly && <span contentEditable={false} className="block-reference-edit">
        <button type="button" aria-label="Изменить ссылку на блок" title="Изменить ссылку"
          onMouseDown={event => event.preventDefault()} onClick={event => {
            event.stopPropagation()
            setError('')
            setDraft({ label: inlineContent.content.map(part => part.text).join(''), url: href })
          }}><Pencil size={12}/></button>
        {draft && <DismissibleDialog ref={dialog} className="cloud-dialog bookmark-dialog" aria-label="Изменить ссылку на блок"
          onClose={() => setDraft(undefined)}>
          <form onSubmit={event => {
            event.preventDefault()
            const label = draft.label.trim()
            if (!label) return
            const target = draft.url.trim() === href && !unavailable ? inlineContent.props
              : getPage && pageHref && resolveBlockReference(draft.url.trim(), getPage, pageHref)
            if (!target) { setError('Вставьте действующую ссылку на блок из этого пространства.'); return }
            updateInlineContent({ type: 'listvaPageLink', props: { pageId: target.pageId, blockId: target.blockId, keepInline: true },
              content: label === inlineContent.content.map(part => part.text).join('') ? inlineContent.content : [{ type: 'text', text: label, styles: {} }] })
            setDraft(undefined)
          }}>
            <div className="dialog-heading"><h2>Ссылка на блок</h2></div>
            <label>Текст ссылки<input autoFocus required value={draft.label} maxLength={180}
              onChange={event => setDraft({ ...draft, label: event.target.value })}/></label>
            <label>Адрес<input type="url" required value={draft.url} aria-invalid={!!error}
              onChange={event => { setError(''); setDraft({ ...draft, url: event.target.value }) }}/></label>
            {error && <p className="error" role="alert">{error}</p>}
            <div className="bookmark-actions"><button type="button" className="button ghost small" onClick={() => setDraft(undefined)}>Отмена</button>
              <button type="submit" className="button primary small">Сохранить</button></div>
          </form>
        </DismissibleDialog>}
      </span>}
    </span>
  },
  toExternalHTML: ({ inlineContent, contentRef }) =>
    <span data-listva-page={inlineContent.props.pageId} data-keep-inline={String(inlineContent.props.keepInline)} data-listva-block={inlineContent.props.blockId}>
      {inlineContent.props.pageId ? <a href={'#' + inlineContent.props.pageId} ref={contentRef}/> : <span ref={contentRef}/>}
    </span>,
  parse: element => element.dataset.listvaPage || element.hasAttribute('data-listva-page') && element.dataset.keepInline === 'true'
    ? { pageId: element.dataset.listvaPage ?? '', keepInline: element.dataset.keepInline === 'true', blockId: element.dataset.listvaBlock ?? '' } : undefined,
}, [createExtension({
  key: 'removeEmptyBlockReferences',
  prosemirrorPlugins: [new Plugin({
    appendTransaction(transactions, _, state) {
      if (!transactions.some(tr => tr.docChanged)) return
      const ranges: { from: number; to: number }[] = []
      state.doc.descendants((node, pos) => {
        if (node.type.name === 'listvaPageLink' && node.attrs.blockId && node.content.size === 0)
          ranges.push({ from: pos, to: pos + node.nodeSize })
      })
      if (!ranges.length) return
      const tr = state.tr
      for (const range of ranges.reverse()) tr.delete(range.from, range.to)
      return tr
    },
  })],
})])

const calloutBlock = createReactBlockSpec({
  type: 'listvaCallout', propSchema: { ...defaultProps, icon: { default: '💡' } }, content: 'none',
}, {
  render: ({ block, editor }) => {
    const { readOnly } = useContext(PageBlocks)
    const Icon = itemIcon(block.props.icon, 'idea')
    return <div className="callout-marker" data-callout-tone={block.props.backgroundColor} contentEditable={false}>
    {readOnly ? <span className="callout-icon"><Icon size={26} aria-hidden="true"/></span>
      : <IconPicker value={block.props.icon} fallback="idea" className="callout-icon" size={26} label="Выбрать иконку акцентного блока"
        onChange={icon => editor.updateBlock(block, { props: { icon } })} />}
    {!readOnly && !block.children.length && <button className="callout-write" type="button" onClick={() => {
      const updated = (editor as unknown as NoteEditor).updateBlock(block.id, { children: [{ type: 'paragraph' }] })
      editor.setTextCursorPosition(updated.children[0])
      editor.focus()
    }}>Добавить текст</button>}
    </div>
  },
  toExternalHTML: ({ block }) => <div data-listva-callout={block.props.icon} data-callout-background={block.props.backgroundColor}>
    {block.props.icon}</div>,
  parse: element => element.hasAttribute('data-listva-callout') ? { icon: element.dataset.listvaCallout || '💡',
    backgroundColor: element.dataset.calloutBackground || 'default' } : undefined,
})

const FormulaPreview = lazy(() => import('./FormulaPreview'))

const formulaBlock = createReactBlockSpec({
  type: 'listvaFormula', propSchema: { ...defaultProps }, content: 'inline',
}, {
  render: ({ block, contentRef, editor }) => {
    const source = block.content.map(part => 'text' in part ? part.text : '').join('')
    return <div className="formula-block">
      <button type="button" className="formula-preview" contentEditable={false} aria-label="Редактировать формулу"
        onClick={() => { editor.setTextCursorPosition(block, 'end'); editor.focus() }}>
        {source ? <Suspense fallback={source}><FormulaPreview source={source} /></Suspense> : 'Введите формулу LaTeX'}
      </button>
      <div className="formula-source" ref={contentRef} />
    </div>
  },
  toExternalHTML: ({ contentRef }) => <code data-listva-formula="" ref={contentRef} />,
  parse: element => element.hasAttribute('data-listva-formula') ? {} : undefined,
})

const mindMapBlock = createReactBlockSpec({
  type: 'listvaMindMap', propSchema: { ...defaultProps, height: { default: 300 } }, content: 'inline',
}, {
  render: ({ block, contentRef, editor }) => {
    const { readOnly } = useContext(PageBlocks)
    return <MindMap block={block} editor={editor as unknown as NoteEditor} contentRef={contentRef} readOnly={!!readOnly}/>
  },
  toExternalHTML: ({ block, contentRef }) => <div data-listva-mind-map={block.props.height} ref={contentRef} />,
  parse: element => element.hasAttribute('data-listva-mind-map') ? { height: Number(element.dataset.listvaMindMap) || 300 } : undefined,
})

const columnsSpec = createReactBlockSpec({
  type: 'listvaColumns', propSchema: { widths: { default: '' } }, content: 'none',
}, {
  render: ({ block, editor }) => {
    const { readOnly } = useContext(PageBlocks)
    const ids = useEditorState({
      editor, on: 'change',
      selector: ({ editor }) => (block.id ? editor?.getBlock(block.id)?.children ?? block.children : block.children).map(item => item.id),
    })
    return <ColumnBoundaries ids={ids ?? []} stored={block.props.widths}
      resize={readOnly ? undefined : widths => editor.updateBlock(block, { props: { widths } })}
      unwrap={readOnly ? undefined : () => {
        const tools = editor as unknown as NoteEditor
        const current = tools.getBlock(block.id)
        if (!current) return
        const children = current.children.flatMap(column => column.children)
        tools.replaceBlocks([current], children.length ? children : [{ type: 'paragraph' }])
      }} />
  },
  toExternalHTML: ({ block }) => <div data-listva-column="listvaColumns" data-column-widths={(portableColumnProps(block) as { widths?: string } | undefined)?.widths ?? ''} />,
  parse: element => element.dataset.listvaColumn === 'listvaColumns'
    ? { widths: (element.dataset.columnWidths ?? '').slice(0, 1000) } : undefined,
})
const columnSpec = createReactBlockSpec({ type: 'listvaColumn', propSchema: {}, content: 'none' }, {
  render: ({ block, editor }) => {
    const { readOnly } = useContext(PageBlocks)
    return <div contentEditable={false}>{!readOnly && <button type="button" className="column-add-below" data-export-control
      aria-label="Добавить блок в колонку" onMouseDown={event => event.preventDefault()} onClick={() => {
        const tools = editor as unknown as NoteEditor
        const column = tools.getBlock(block.id)
        if (!column) return
        const last = column.children.at(-1)
        const next = last ? tools.insertBlocks([{ type: 'paragraph' }], last, 'after')[0]
          : tools.updateBlock(column, { children: [{ type: 'paragraph' }] }).children[0]
        if (next) { tools.setTextCursorPosition(next); tools.focus() }
      }}>+</button>}</div>
  },
  toExternalHTML: () => <div data-listva-column="listvaColumn" />,
  parse: element => element.dataset.listvaColumn === 'listvaColumn' ? {} : undefined,
})

const sharedCheckBlock = createReactBlockSpec({
  type: 'listvaSharedCheck', propSchema: { ...defaultProps, checked: { default: false } }, content: 'inline',
}, {
  render: ({ block, contentRef }) => {
    const { sharedChecks } = useContext(PageBlocks)
    const checked = sharedChecks?.values[block.id] ?? block.props.checked
    const label = block.content.map(part => 'text' in part ? part.text
      : 'content' in part ? typeof part.content === 'string' ? part.content : part.content?.map(text => text.text).join('') ?? '' : '').join('')
    return <div className="shared-check" data-checked={checked}>
      <label className="shared-check-target" contentEditable={false}>
        <input type="checkbox" checked={checked} aria-label={label || 'Отметить задачу'}
          onChange={event => sharedChecks?.change(block.id, event.currentTarget.checked)} />
      </label>
      <p className="shared-check-text" ref={contentRef}/>
    </div>
  },
})

const emojiBlock = createReactBlockSpec({
  type: 'listvaEmoji', propSchema: { ...defaultProps, emoji: { default: '😀' } }, content: 'none',
}, {
  parse: element => {
    const emoji = standaloneEmoji(element.dataset.inlifeEmoji)
    return emoji ? { emoji } : undefined
  },
  render: ({ block }) => {
    const { chooseEmoji } = useContext(PageBlocks)
    return <div className="emoji-block">{chooseEmoji
      ? <button className="emoji-block-button" type="button" contentEditable={false} aria-label="Заменить эмодзи"
          onMouseDown={event => event.preventDefault()} onClick={() => chooseEmoji(block.id)}>
          <EmojiArtwork emoji={block.props.emoji} size={26} />
        </button>
      : <EmojiArtwork emoji={block.props.emoji} size={26} />}</div>
  },
  toExternalHTML: ({ block }) => <span data-inlife-emoji={block.props.emoji}>{block.props.emoji}</span>,
})

const codeLanguages = Object.entries(codeBlockOptions.supportedLanguages)
  .filter(([id]) => id !== 'text')
  .sort(([, a], [, b]) => a.name.localeCompare(b.name, 'en'))
const codeBlockSpec = createCodeBlockSpec({ ...codeBlockOptions, defaultLanguage: 'text', indentLineWithTab: true })
codeBlockSpec.implementation.render = (block, editor) => {
  const rendered = createCodeBlock(block, editor)
  const header = document.createElement('div')
  header.className = 'code-language-heading'
  header.contentEditable = 'false'
  const current = block.props.language
  const currentName = current === 'text' ? 'Обычный текст' : codeLanguages.find(([id]) => id === current)?.[1].name ?? current
  const label = document.createElement('span')
  label.className = 'code-language-label'
  label.textContent = currentName

  const menu = document.createElement('div')
  menu.className = 'popup settings-select-options code-language-menu'
  menu.popover = 'auto'
  menu.id = 'code-language-' + crypto.randomUUID()
  menu.setAttribute('role', 'listbox')
  menu.setAttribute('aria-label', 'Язык программирования')

  const trigger = document.createElement('button')
  trigger.type = 'button'
  trigger.className = 'code-language-trigger'
  trigger.textContent = currentName
  trigger.setAttribute('aria-haspopup', 'listbox')
  trigger.setAttribute('aria-controls', menu.id)
  trigger.setAttribute('aria-label', 'Язык программирования: ' + currentName)
  trigger.popoverTargetElement = menu
  trigger.addEventListener('mousedown', event => event.preventDefault())
  trigger.addEventListener('click', event => {
    event.preventDefault()
    if (!editor.isEditable) return
    if (menu.matches(':popover-open')) menu.hidePopover()
    else menu.showPopover({ source: trigger })
  })
  const choices = [['text', { name: 'Обычный текст' }] as const, ...codeLanguages]
  const buttons = choices.map(([id, language]) => {
    const option = document.createElement('button')
    option.type = 'button'
    option.setAttribute('role', 'option')
    option.setAttribute('aria-selected', String(id === current))
    const caption = document.createElement('span')
    caption.textContent = language.name
    option.append(caption)
    option.addEventListener('click', () => {
      menu.hidePopover()
      trigger.focus({ preventScroll: true })
      if (id !== current && editor.isEditable && editor.getBlock(block.id)) {
        editor.updateBlock(block.id, { props: { language: id } })
      }
    })
    menu.append(option)
    return option
  })
  trigger.addEventListener('keydown', event => {
    if (!editor.isEditable || !['ArrowUp', 'ArrowDown'].includes(event.key)) return
    event.preventDefault()
    if (!menu.matches(':popover-open')) menu.showPopover({ source: trigger })
    const selected = buttons.find(button => button.getAttribute('aria-selected') === 'true') ?? buttons[0]
    selected?.focus()
  })
  menu.addEventListener('keydown', event => {
    if (!['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) return
    event.preventDefault()
    const index = buttons.findIndex(button => button === document.activeElement)
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1
      : (index + (event.key === 'ArrowUp' ? -1 : 1) + buttons.length) % buttons.length
    buttons[next]?.focus()
  })
  for (const event of ['pointerdown', 'mousedown', 'keydown', 'click']) header.addEventListener(event, input => input.stopPropagation())
  header.append(trigger, label)
  // Position changes on the popup must not be observed as edits to the code block.
  document.body.append(menu)
  editor.registerPortalElement(menu)
  const frame = document.createElement('div')
  frame.className = 'inlife-code-block'
  frame.dataset.contentType = 'codeBlock'
  frame.append(header, rendered.dom)
  const unbind = bindAnchoredPopover(trigger, menu)
  return { ...rendered, dom: frame, destroy: () => { unbind(); editor.unregisterPortalElement(menu); menu.remove(); rendered.destroy() } }
}

export const editorSchema = BlockNoteSchema.create().extend({ blockSpecs: {
  heading: createHeadingBlockSpec({ levels: [1, 2, 3, 4], allowToggleHeadings: true }),
  codeBlock: codeBlockSpec,
  listvaEmoji: emojiBlock(),
  listvaSharedCheck: sharedCheckBlock(),
  listvaMindMap: mindMapBlock(),
  listvaFormula: formulaBlock(),
  listvaColumns: columnsSpec(),
  listvaColumn: columnSpec(),
  listvaDatabase: databaseBlock(),
  listvaDrive: driveBlock(),
  listvaCalendar: calendarBlock(),
  listvaLiveEmbed: liveEmbedBlock(),
  listvaHtmlWidget: htmlWidgetBlock(),
  audio: audioBlock(),
  video: videoBlock(),
  image: imageBlock(),
  listvaCallout: calloutBlock(),
  listvaSynced: syncedBlock(),
  listvaBookmark: bookmarkBlock(),
  listvaSubpage: subpageBlock(),
}, inlineContentSpecs: { listvaPageLink: pageLink, listvaInlineEmoji: inlineEmoji } })
export type NoteBlock = PartialBlock<typeof editorSchema.blockSchema, typeof editorSchema.inlineContentSchema, typeof editorSchema.styleSchema>

export function blockPlacements(blocks: NoteBlock[]) {
  const databases = new Set<string>()
  const pages = new Set<string>()
  const visit = (items: NoteBlock[]) => {
    for (const block of items) {
      if (block.type === 'listvaDatabase' && block.props?.databaseId) databases.add(block.props.databaseId)
      visitBlockPageLinks(block, id => pages.add(id))
      if (block.children?.length) visit(block.children)
    }
  }
  visit(blocks)
  return { databases, pages }
}
