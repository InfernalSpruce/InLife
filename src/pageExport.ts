import { HTML_WIDGET_EXPORT } from './htmlWidgetPolicy'
import { strToU8, zip } from 'fflate'
import { visibleWorkspacePages } from './pageBranches'
import { isLiveService, liveServices, liveServiceLink, providerVideo } from './embeddedSources'
import { driveLink } from './driveLink'
import { decodeFile, fieldDisplayValue } from './fieldValues'
import { dateInputValue, titleOf, type Page, type Workspace, type Cell, type Database, type Row } from './model'
import { attachmentParts } from './storage'
import { exportName } from './exportNames'

export type ExportFormat = 'pdf' | 'docx' | 'png' | 'md'
export type Run = { text: string; href?: string; target?: string; bold?: boolean; italic?: boolean; underline?: boolean; strike?: boolean; code?: boolean }
export type Part = {
  kind: string; runs?: Run[]; level?: number; sections?: Part[]; grid?: string[][]; gridRuns?: Run[][][];
  file?: { name: string; source: string; image: boolean }; tone?: string; language?: string; icon?: string
}
export type PageExportState = { hidden: Set<string>; hiddenPaths: Set<string>; databases: Map<string, { fields: Set<string>; rows: Set<string> }> }
export type ExportPage = { fragment?: boolean; id: string; parentId?: string; title: string; path: string; parts: Part[] }

export function fileName(value: string) {
  return exportName(value, 100, 'Страница')
}

export function linkAddress(value: string) {
  try {
    const url = new URL(value)
    return /^(https?:|mailto:|tel:)$/.test(url.protocol) && !url.username && !url.password ? url.href : undefined
  } catch { return undefined }
}

export const fileExtension = (mime: string) => ({
  'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp', 'image/svg+xml': '.svg',
  'image/gif': '.gif', 'image/avif': '.avif', 'image/bmp': '.bmp', 'application/pdf': '.pdf',
} as Record<string, string>)[mime] ?? ''

export async function exportAttachment(scope: string, source: string, signal?: AbortSignal, remote = false) {
  const timeout = AbortSignal.timeout(15_000)
  const wait = signal ? AbortSignal.any([signal, timeout]) : timeout
  try {
    if (/^listva-(file|chunks):/.test(source)) {
      const { count, mime, read } = attachmentParts(scope, source)
      const parts = []
      for (let index = 0; index < count; index++) parts.push(await read(index, wait))
      return new Blob(parts, { type: mime || parts[0]?.type })
    }
    const url = remote && (source.startsWith('/') && !source.startsWith('//')
      ? new URL(source, location.origin).href : linkAddress(source))
    if (!url || !/^https?:\/\//i.test(url)) return
    const response = await fetch(url, { signal: wait, credentials: 'omit', referrerPolicy: 'no-referrer' })
    return response.ok ? await response.blob() : undefined
  } catch { return undefined }
}

export function inlineRuns(content: unknown): Run[] {
  if (typeof content === 'string') return [{ text: content }]
  if (Array.isArray(content)) return content.flatMap(inlineRuns)
  if (!content || typeof content !== 'object') return []
  if ('text' in content && typeof content.text === 'string') {
    const run: Run = { text: content.text }
    const styles = 'styles' in content && content.styles
    if (styles && typeof styles === 'object') {
      for (const key of ['bold', 'italic', 'underline', 'strike', 'code'] as const) {
        if ((styles as Record<string, unknown>)[key] === true) run[key] = true
      }
    }
    return [run]
  }
  if ('type' in content && content.type === 'listvaInlineEmoji' && 'props' in content) {
    const props = content.props as { emoji?: string } | undefined
    return props?.emoji ? [{ text: props.emoji }] : []
  }
  if ('content' in content) {
    const href = 'href' in content && typeof content.href === 'string' ? content.href : ''
    const props = 'type' in content && content.type === 'listvaPageLink' && 'props' in content
      ? content.props as { pageId?: unknown; keepInline?: unknown } | undefined : undefined
    const target = typeof props?.pageId === 'string' && props.pageId ? props.pageId : undefined
    return inlineRuns(content.content).map(run => ({ ...run,
      ...(props?.keepInline === true ? { bold: true, underline: true } : {}),
      href: linkAddress(href) ?? run.href,
      target: target ?? (href.startsWith('#') ? href.slice(1) : run.target) }))
  }
  return []
}

function cellText(value: Cell | undefined) {
  return Array.isArray(value) ? value.join(', ') : typeof value === 'boolean' ? value ? 'Да' : 'Нет' : String(value ?? '')
}

export function hiddenExportRecordFields(page: Page, database: Database, state?: PageExportState) {
  if (!state) return new Set<string>()
  const hidden = new Set(page.hiddenPropertyIds ?? [])
  const shown = state.databases.get(database.id)?.fields
  if (shown) for (const field of database.fields) if (!shown.has(field.id)) hidden.add(field.id)
  return hidden
}

export function exportPages(workspace: Workspace, root: Page, descendants: boolean, state?: PageExportState, fragment = false): ExportPage[] {
  const pages = new Map(visibleWorkspacePages(workspace.pages).map(page => [page.id, page]))
  const hiddenPageIds = new Set(workspace.pages.filter(page => !pages.has(page.id)).map(page => page.id))
  const dbs = new Map(workspace.databases.map(database => [database.id, database]))
  const hiddenRows = new Set<string>()
  const displayedRows = new Set<string>()
  for (const [id, view] of state?.databases ?? []) for (const row of dbs.get(id)?.rows ?? []) {
    const group = view.rows.has(row.pageId) ? displayedRows : hiddenRows
    group.add(row.pageId)
  }
  for (const id of displayedRows) hiddenRows.delete(id)
  const children = new Map<string, Page[]>()
  for (const page of pages.values()) {
    if (!page.parentId) continue
    const list = children.get(page.parentId) ?? []
    list.push(page)
    children.set(page.parentId, list)
  }

  const value = (database: Database, row: Row, field: Database['fields'][number]) => {
    const display = fieldDisplayValue(field, {
      row, page: pages.get(row.pageId), fields: database.fields, databases: workspace.databases, pages, hiddenPageIds, scope: '',
    })
    if (field.kind !== 'date' || typeof display !== 'string') return cellText(display)
    return display.split('|').map(value => {
      const day = dateInputValue(value)
      const time = /[T ](\d{2}:\d{2})/.exec(value)?.[1]
      return day ? day.split('-').reverse().join('.') + (time ? ' ' + time : '') : value
    }).join(' – ')
  }
  function hasBody(blocks: Page['blocks']): boolean {
    return blocks.some(block => inlineRuns(block.content).some(run => run.text.trim())
      || ['listvaDatabase', 'listvaSubpage', 'listvaDrive', 'listvaCalendar', 'listvaBookmark', 'listvaLiveEmbed', 'listvaHtmlWidget', 'listvaEmoji', 'image', 'file', 'video', 'audio', 'table', 'divider'].includes(block.type ?? '')
      || !!block.children && hasBody(block.children))
  }
  const recordFiles = (fields: Database['fields'], row: Row): Part[] => fields.filter(field => field.kind === 'files')
    .flatMap(field => {
      const stored = row.cells[field.id]
      return (Array.isArray(stored) ? stored : typeof stored === 'string' && stored ? [stored] : []).map(entry => {
        const { name, source, referenceOnly } = decodeFile(entry)
        return referenceOnly ? { kind: 'paragraph', runs: [{ text: name, href: linkAddress(source) }] }
          : { kind: 'file', file: { name, source, image: false } }
      })
    })
  const results: ExportPage[] = []
  const seen = new Set<string>()
  function visit(page: Page, parentId?: string) {
    if (seen.has(page.id) || (page.id !== root.id && hiddenRows.has(page.id))) return
    seen.add(page.id)
    const view = page.id === root.id ? state : undefined
    const embedded = new Set<string>()
    const linked = new Set<string>()
    const record = workspace.databases.find(database => database.rows.some(row => row.pageId === page.id))
    const row = record?.rows.find(row => row.pageId === page.id)
    function databasePart(id: string): Part[] {
      const database = dbs.get(id)
      if (!database || embedded.has(id) || view && !view.databases.has(id)) return []
      embedded.add(id)
      const displayed = view?.databases.get(id)
      const fields = displayed ? [...displayed.fields].flatMap(id => database.fields.find(field => field.id === id) ?? []) : database.fields
      const byPage = displayed ? new Map(database.rows.map(row => [row.pageId, row])) : undefined
      const rows = (displayed ? [...displayed.rows].flatMap(id => byPage!.get(id) ?? []) : database.rows)
        .filter(row => pages.has(row.pageId))
      return [{ kind: 'heading', level: 2, runs: [{ text: database.name }] }, { kind: 'table', grid: [
        [database.titleFieldName || 'Название', ...fields.map(field => field.name)],
        ...rows.map(row => [titleOf(pages.get(row.pageId)), ...fields.map(field => value(database, row, field))]),
      ] }, ...rows.flatMap(row => {
        const files = recordFiles(fields, row)
        return files.length ? [{ kind: 'heading', level: 3, runs: [{ text: titleOf(pages.get(row.pageId)) }] }, ...files] : []
      })]
    }
    function blocks(items: Page['blocks'], parent: number[] = []): Part[] {
      return items.flatMap<Part>((block, index) => {
        const path = [...parent, index]
        const props = (block.props ?? {}) as { databaseId?: string; pageId?: string; url?: string; name?: string; caption?: string;
          level?: number; checked?: boolean; language?: string; backgroundColor?: string; icon?: string }
        if (block.type === 'listvaDatabase') return databasePart(props.databaseId ?? '')
        if (block.type === 'listvaEmoji') return [{ kind: 'paragraph', runs: [{ text: block.props?.emoji ?? '😀' }] }]
        if (block.type === 'listvaLiveEmbed') {
          const href = liveServiceLink(block.props?.service ?? '', block.props?.url ?? '')?.original
          const service = block.props?.service ?? ''
          return href ? [{ kind: 'paragraph', runs: [{ text: block.props?.name || (isLiveService(service) ? liveServices[service].name : href), href }] }] : []
        }
        if (block.type === 'video') {
          const url = block.props?.url ?? ''
          const source = providerVideo(url)
          if (source) return [{ kind: 'paragraph', runs: [{ text: block.props?.caption || block.props?.name || source.label, href: url }] }]
        }
        if (block.type === 'listvaBookmark') {
          const url = linkAddress(block.props?.url ?? '')
          return url ? [{ kind: 'paragraph', runs: [
            { text: block.props?.title || url, href: url, bold: true },
            ...(block.props?.description ? [{ text: ' — ' + block.props.description }] : []),
          ] }] : []
        }
        if (block.type === 'listvaCalendar') {
          return [{ kind: 'paragraph', runs: [{ text: block.props?.name || 'Google Календарь', href: linkAddress(block.props?.url ?? '') }] }]
        }
        if (block.type === 'listvaDrive') {
          const link = driveLink(block.props?.url ?? '')
          return [{ kind: 'paragraph', runs: [{ text: block.props?.name || 'Документ Google Диска', href: link?.original }] }]
        }
        if (block.type === 'listvaSubpage') {
          const target = pages.get(props.pageId ?? '')
          if (!target) return []
          linked.add(target.id)
          return [{ kind: 'paragraph', runs: [{ text: block.props?.label || titleOf(target), target: target.id, bold: true }] }]
        }
        const collapsed = (block.id && view?.hidden.has(block.id)) || view?.hiddenPaths.has(path.join('/'))
        const sections = block.children?.length && !collapsed ? blocks(block.children, path) : undefined
        const media = ['image', 'file', 'video', 'audio'].includes(block.type ?? '')
        const name = props.caption || props.name || (block.type === 'image' ? 'Изображение' : 'Вложение')
        const file = media && props.url ? { name, source: props.url, image: block.type === 'image' } : undefined
        const runs = block.type === 'listvaHtmlWidget' ? [{ text: HTML_WIDGET_EXPORT }] : inlineRuns(block.content)
        for (const run of runs) if (run.target) linked.add(run.target)
        const content = block.content as { rows?: { cells: unknown[] }[] } | undefined
        const gridRuns = block.type === 'table' ? content?.rows?.map(row => row.cells.map(inlineRuns)) : undefined
        const grid = gridRuns?.map(row => row.map(cell => cell.map(run => run.text).join('')))
        const kind = block.type === 'listvaHtmlWidget' ? 'paragraph' : block.type === 'checkListItem' ? (props.checked ? 'checked' : 'unchecked') : block.type ?? 'paragraph'
        if (!runs.some(run => run.text) && !sections?.length && !file && !grid?.length && kind !== 'divider') return []
        return [{ kind, runs, level: props.level, sections, file, grid, gridRuns, tone: props.backgroundColor, language: props.language, icon: props.icon }]
      })
    }
    const parts: Part[] = []
    if (page.cover && !page.cover.startsWith('preset:')) parts.push({ kind: 'image', file: { name: 'Обложка', source: page.cover, image: true } })
    if (!fragment && record && row) {
      const hidden = hiddenExportRecordFields(page, record, state)
      const fields = record.fields.filter(field => !hidden.has(field.id))
      if (fields.length) parts.push({
        kind: 'table', grid: [['Свойство', 'Значение'], ...fields.map(field => [field.name, value(record, row, field)])],
      }, ...recordFiles(fields, row))
    }
    parts.push(...blocks(page.blocks), ...page.databaseIds.flatMap(databasePart))
    const nested = new Map((children.get(page.id) ?? []).filter(child => !hiddenRows.has(child.id)).map(child => [child.id, child]))
    if (descendants) {
      for (const id of embedded) for (const entry of dbs.get(id)?.rows ?? []) {
        if (hiddenRows.has(entry.pageId) || view && !view.databases.get(id)?.rows.has(entry.pageId)) continue
        const child = pages.get(entry.pageId)
        if (child && child.id !== page.id && (child.cover || child.databaseIds.length || children.has(child.id) || hasBody(child.blocks))) {
          nested.set(child.id, child)
        }
      }
      for (const child of nested.values()) if (!linked.has(child.id) && !seen.has(child.id)) {
        parts.push({ kind: 'paragraph', runs: [{ text: titleOf(child), target: child.id }] })
      }
    }
    results.push({ fragment, id: page.id, parentId, title: titleOf(page), path: (results.length + 1) + ' — ' + fileName(titleOf(page)), parts })
    if (descendants) for (const child of nested.values()) visit(child, page.id)
  }
  visit(root)
  return results
}

export const partText = (part: Part) => (part.runs ?? []).map(run => run.text).join('')
export const listPrefix: Record<string, string> = { bulletListItem: '• ', numberedListItem: '1. ', checked: '☑ ', unchecked: '☐ ', toggleListItem: '▸ ' }

export function packExportZip(files: Record<string, Uint8Array>, level: 0 | 6 = 6) {
  return new Promise<Blob>((resolve, reject) => {
    zip(files, { level }, (error, bytes) => {
      if (error) reject(error)
      else resolve(new Blob([new Uint8Array(bytes)], { type: 'application/zip' }))
    })
  })
}

export async function exportFile(format: ExportFormat, workspace: Workspace, root: Page, descendants: boolean, scope: string,
  state?: PageExportState, folders = false, signal?: AbortSignal, fragment = false) {
  signal?.throwIfAborted()
  const pages = exportPages(workspace, root, descendants, state, fragment)
  const name = fileName((fragment ? "Блоки — " : "") + titleOf(root))
  const files = Object.create(null) as Record<string, Uint8Array>
  const unavailable = new Set<string>()
  const blobs = new Map<string, Promise<Blob | undefined>>()
  const resolve = (source: string) => {
    if (!blobs.has(source)) blobs.set(source, exportAttachment(scope, source, signal, true))
    return blobs.get(source)!
  }
  const images = new Map<string, Promise<ExportImage | undefined>>()
  const image = (source: string) => {
    if (!images.has(source)) images.set(source, (async () => {
      const blob = await resolve(source)
      if (!blob) return
      try {
        if (!blob.type.startsWith('image/')) return
        const bitmap = await createImageBitmap(blob)
        const canvas = document.createElement('canvas')
        const scale = Math.min(1, 1500 / Math.max(bitmap.width, bitmap.height))
        canvas.width = Math.max(1, Math.round(bitmap.width * scale))
        canvas.height = Math.max(1, Math.round(bitmap.height * scale))
        const context = canvas.getContext('2d')!
        context.fillStyle = '#fff'; context.fillRect(0, 0, canvas.width, canvas.height)
        context.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
        bitmap.close()
        const data = canvas.toDataURL('image/jpeg', 0.88)
        const binary = atob(data.slice(data.indexOf(',') + 1))
        return { data, bytes: Uint8Array.from(binary, char => char.charCodeAt(0)), width: canvas.width, height: canvas.height }
      } catch { return undefined }
    })().then(result => { if (!result) unavailable.add(source); return result }))
    return images.get(source)!
  }
  if (format === 'docx' || format === 'pdf') {
    const { makeDocument } = await import('./pageExportDocument')
    return { blob: await makeDocument(format, pages, image), name: name + '.' + format, unavailable: unavailable.size }
  }
  if (format === 'png') {
    const { makeImages } = await import('./pageExportImage')
    const captures = await makeImages(pages, image)
    if (captures.length === 1) return { blob: captures[0].blob, name: name + '.png', unavailable: unavailable.size }
    for (const item of captures) files[item.name] = new Uint8Array(await item.blob.arrayBuffer())
    return { blob: await packExportZip(files), name: name + ' — PNG.zip', unavailable: unavailable.size }
  }
  const assetPaths = new Map<string, string>()
  async function asset(file: NonNullable<Part['file']>) {
    if (assetPaths.has(file.source)) return assetPaths.get(file.source)
    const local = /^listva-(file|chunks):/.test(file.source)
    if (!local && !file.image) return linkAddress(file.source)
    const blob = await resolve(file.source)
    if (!blob || (!local && !blob.type.startsWith('image/'))) {
      unavailable.add(file.source)
      return linkAddress(file.source)
    }
    const ext = fileExtension(blob.type)
    const base = fileName(file.name)
    const path = 'Вложения/' + (assetPaths.size + 1) + ' — ' + base + (ext && !base.toLowerCase().endsWith(ext) ? ext : '')
    assetPaths.set(file.source, path)
    files[path] = new Uint8Array(await blob.arrayBuffer())
    return path
  }
  const paths = new Map<string, string>()
  const parentPaths = new Map<string, string>()
  const withChildren = new Set(pages.map(page => page.parentId))
  for (const page of pages) {
    const parent = folders && page.parentId ? parentPaths.get(page.parentId) ?? '' : ''
    const path = parent + page.path
    paths.set(page.id, path + '.md')
    if (withChildren.has(page.id)) parentPaths.set(page.id, path + '/')
  }
  function relativePath(from: string, to: string) {
    const base = from.split('/').slice(0, -1)
    const target = to.split('/')
    let shared = 0
    while (shared < base.length && base[shared] === target[shared]) shared++
    return '../'.repeat(base.length - shared) + target.slice(shared).join('/')
  }
  const escape = (text: string) => text.replace(/[\\*`_~\[\]<>|]/g, '\\$&')
  const mdLink = (path: string) => encodeURI(path).replace(/[()#]/g, char => '%' + char.charCodeAt(0).toString(16))
  const inlines = (file: string, runs: Run[] = []) => runs.map(run => {
    const path = run.target ? paths.get(run.target) : undefined
    const code = run.code ? '\x60'.repeat(Math.max(1, ...(run.text.match(/`+/g) ?? []).map(match => match.length + 1))) : ''
    let text = run.code ? code + run.text + code : escape(run.text)
    if (run.bold) text = '**' + text + '**'
    if (run.italic) text = '*' + text + '*'
    if (run.strike) text = '~~' + text + '~~'
    const href = path ? mdLink(relativePath(file, path)) : run.href
    return href ? '[' + text + '](<' + href.replace(/[>|\s]/g, char => encodeURIComponent(char)) + '>)' : text
  }).join('')
  async function markdown(parts: Part[], file: string): Promise<string> {
    const lines: string[] = []
    let ordered = 0
    for (const part of parts) {
      ordered = part.kind === 'numberedListItem' ? ordered + 1 : 0
      let line = inlines(file, part.runs)
        .replace(/^([ ]{0,3})(#{1,6}(?=\s|$)|[-+](?=\s|$)|-(?=-{2,}[ \t]*$))/gm, '$1\\$2')
        .replace(/^([ ]{0,3}\d{1,9})([.)])(?=\s|$)/gm, '$1\\$2')
      if (part.grid?.length) {
        const row = (cells: string[]) => '| ' + cells.map(cell => escape(cell).replace(/\r?\n/g, '<br>')).join(' | ') + ' |'
        const rendered = part.gridRuns?.map(cells => '| ' + cells
          .map(cell => inlines(file, cell).replace(/\r?\n/g, '<br>')).join(' | ') + ' |') ?? part.grid.map(row)
        line = [rendered[0], row(part.grid[0].map(() => '---')), ...rendered.slice(1)].join('\n')
      } else if (part.file) {
        const href = await asset(part.file)
        line = href ? (part.file.image ? '!' : '') + '[' + escape(part.file.name) + '](<' +
          (href === part.file.source ? href.replace(/[>\s]/g, char => encodeURIComponent(char)) : mdLink(relativePath(file, href))) + '>)' : escape(part.file.name)
      } else if (part.kind === 'heading') line = '#'.repeat(Math.min(6, (part.level ?? 1) + 1)) + ' ' + line
      else if (part.kind === 'divider') line = '---'
      else if (part.kind === 'codeBlock') {
        const code = partText(part)
        const fence = '\x60'.repeat(Math.max(3, ...(code.match(/`+/g) ?? []).map(match => match.length + 1)))
        line = fence + (/^[\w+-]{1,30}$/.test(part.language ?? '') ? part.language : '') + '\n' + code + '\n' + fence
      } else if (part.kind === 'listvaFormula') line = '$$\n' + partText(part) + '\n$$'
      else if (part.kind === 'bulletListItem' || part.kind === 'toggleListItem') line = '- ' + line
      else if (part.kind === 'numberedListItem') line = ordered + '. ' + line
      else if (part.kind === 'checked' || part.kind === 'unchecked') line = '- [' + (part.kind === 'checked' ? 'x' : ' ') + '] ' + line
      const children = part.sections && await markdown(part.sections, file)
      if (children) {
        const nested = ['bulletListItem', 'numberedListItem', 'checked', 'unchecked', 'toggleListItem'].includes(part.kind)
        line += (line ? '\n\n' : '') + (nested ? children.split('\n').map(row => row ? '    ' + row : '').join('\n') : children)
      }
      if (part.kind === 'quote' || part.kind === 'listvaCallout') line = line.split('\n').map(row => '> ' + row).join('\n')
      if (line) lines.push(line)
    }
    return lines.join('\n\n')
  }
  let only = ''
  for (const page of pages) {
    signal?.throwIfAborted()
    const file = paths.get(page.id)!
    only = (page.fragment ? '' : '# ' + escape(page.title) + '\n\n') + await markdown(page.parts, file) + '\n'
    files[file] = strToU8(only)
    if (pages.length > 1) await new Promise(resolve => setTimeout(resolve, 0))
  }
  return pages.length === 1 && !assetPaths.size
    ? { blob: new Blob([only], { type: 'text/markdown;charset=utf-8' }), name: name + '.md', unavailable: unavailable.size }
    : { blob: await packExportZip(files), name: name + ' — Markdown.zip', unavailable: unavailable.size }
}

export type ExportImage = { data: string; bytes: Uint8Array; width: number; height: number }
export type LoadImage = (source: string) => Promise<ExportImage | undefined>

export function tableBands(grid: string[][], columns = 5) {
  if ((grid[0]?.length ?? 0) <= columns) return [grid]
  const bands = []
  for (let start = 1; start < grid[0].length; start += columns - 1) {
    bands.push(grid.map(row => [row[0], ...row.slice(start, start + columns - 1)]))
  }
  return bands
}
