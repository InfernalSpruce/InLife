import { blockPath } from './blockReferences'
import { HTML_WIDGET_PRIVATE } from './htmlWidgetPolicy'
import { isCoverPreset } from './coverPresets'
import { rowsInVisibleGroups } from './boardGroups'
import { liveServiceLink, providerVideo } from './embeddedSources'
import { bookmarkUrl, previewImage } from './WebBookmark'
import { localDateKey } from './calendarDates'
import { DEFAULT_TABLE_VIEW, isChoice, migrateStatusFields, relationPageIds, titleOf, type Database, type Page, type Row, type Workspace } from './model'
import { compareCells, filterPlan, filterRules, matchesFilter, matchesFilterPlan, ruleFieldKind, sortRules } from './databaseRules'
import { computedKinds, decodeFile, fieldDisplayValue, recordFieldValue } from './fieldValues'
import { visibleWorkspacePages } from './pageBranches'
import { pageBranch } from './publicationTree'

export const SHARE_VISIBILITY_VERSION = 8

export type Presentation = { outline: boolean; path: boolean; download: boolean; tree?: boolean }
export const defaultPresentation: Presentation = { outline: false, path: true, download: false, tree: false }
export type PublishedDocument = {
  version: 2; selectionVersion?: 1; visibilityVersion?: number; revision: number; syncId: string; root: string; pages: Page[]
  databases: Database[]; presentation: Presentation
}

function privateExternalUrl(value: unknown) {
  if (typeof value !== 'string') return false
  try {
    const url = new URL(value)
    if (url.username || url.password || providerVideo(value)?.privateLink) return true
    if ((url.hostname === 'buildin.ai' || url.hostname.endsWith('.buildin.ai')) && /^\/(?:docs|page|database)\//i.test(url.pathname)) return true
    const secrets = /^(?:access[_-]?token|refresh[_-]?token|token|password|api[_-]?key|client[_-]?secret|authkey|resourcekey|signature|sig|x-amz-.+|x-goog-.+|key-pair-id)$/i
    return Array.from(url.searchParams.keys()).some(key => secrets.test(key)) ||
      Array.from(new URLSearchParams(url.hash.slice(1)).keys()).some(key => secrets.test(key))
  } catch { return false }
}

export function publicMedia(value: unknown) {
  if (typeof value !== 'string') return undefined
  if (isCoverPreset(value)) return value
  try {
    const url = new URL(value)
    if (url.protocol === 'https:' && !privateExternalUrl(value)) return url.href
  } catch { return undefined }
}

export function publishedDocument(workspace: Workspace, root: string, includeChildren: boolean,
  presentation: Presentation, revision: number, selectedChildren?: readonly string[] | null): PublishedDocument {
  const { pages, databases } = migrateStatusFields(workspace)
  const today = localDateKey()
  const byId = new Map(visibleWorkspacePages(pages).map(page => [page.id, page]))
  const hiddenPageIds = new Set(pages.filter(page => !byId.has(page.id)).map(page => page.id))
  const included = new Set<string>()
  if (byId.has(root)) included.add(root)
  const branches = pageBranch(byId.values(), root)
  const selected = selectedChildren == null ? null : new Set(selectedChildren)
  const excluded = new Set<string>()
  for (const { page, parentId } of branches) {
    if (includeChildren && (!selected || selected.has(page.id)) && included.has(parentId)) included.add(page.id)
    else if (selected) { excluded.add(page.id); hiddenPageIds.add(page.id) }
  }
  const databaseViews = new Map<string, NonNullable<Database['views']>>()
  for (const id of included) {
    const page = byId.get(id)!
    const ids = new Set(page.databaseIds)
    function collect(blocks: Page['blocks']) {
      for (const block of blocks) {
        if (block.type === 'listvaDatabase' && block.props?.databaseId) ids.add(block.props.databaseId)
        if (block.children) collect(block.children)
      }
    }
    collect(page.blocks)
    for (const databaseId of ids) {
      const database = databases.find(item => item.id === databaseId)
      if (!database) continue
      const views = page.linkedViews?.[databaseId] ?? database.views
      databaseViews.set(databaseId, [...(databaseViews.get(databaseId) ?? []), ...(views?.length ? views : [DEFAULT_TABLE_VIEW])])
    }
  }
  const related = new Map<string, string>()
  const fieldIdsByDatabase = new Map<string, Set<string>>()
  const publicDatabases = databases.flatMap<Database>(database => {
    const views = databaseViews.get(database.id)
    if (!views) return []
    const fields = database.fields.filter(field => views.some(view => !view.hiddenFieldIds?.includes(field.id)))
      .filter(field => field.kind !== 'created-by' && field.kind !== 'edited-by')
    const allowed = new Set(['title', ...fields.map(field => field.id)])
    fieldIdsByDatabase.set(database.id, allowed)
    const fieldMap = new Map(database.fields.map(field => [field.id, field]))
    const groupFields = database.fields.filter(field => isChoice(field.kind) || ['date', 'checkbox', 'text', 'number'].includes(field.kind))
    const kindOf = (id: string) => id === 'title' ? 'text' as const : ruleFieldKind(fieldMap.get(id))
    const contextFor = (row: Row) => ({ row, page: byId.get(row.pageId), fields: database.fields, databases, pages: byId, hiddenPageIds, scope: 'local', allowImportedSnapshot: false })
    const read = (row: Row, fieldId: string) => {
      if (fieldId === 'title') return byId.get(row.pageId)?.title
      const field = fieldMap.get(fieldId)
      if (!field) return
      const context = contextFor(row)
      return computedKinds.has(field.kind) ? recordFieldValue(field, context) : fieldDisplayValue(field, context)
    }
    const availableRows = database.rows.filter(row => byId.has(row.pageId))
    const visibleRows = new Set<string>()
    for (const view of views) {
      const layout = view.layout ?? 'table'
      const grouping = view.boardGroup
      const groupedBy = groupFields.find(field => field.id === (grouping?.fieldId ?? (layout === 'board' ? view.displayFieldId : undefined)))
        ?? (layout === 'board' ? groupFields.find(field => isChoice(field.kind)) ?? groupFields[0] : undefined)
      const subgroup = layout === 'board' ? groupFields.find(field => field.id === view.boardSubgroup?.fieldId && field.id !== groupedBy?.id) : undefined
      const filters = view.filtersEnabled === false ? { rules: [], groups: [] }
        : filterPlan(filterRules(view), view.filterGroups ?? [], kindOf, today)
      let matching = availableRows.filter(row => matchesFilterPlan(filters, view.filterMode,
        rule => matchesFilter(rule, read(row, rule.fieldId), kindOf(rule.fieldId) ?? 'text')))
      if (view.limit) {
        const sorts = view.sortsEnabled === false ? [] : sortRules(view).filter(rule => kindOf(rule.fieldId))
        if (sorts.length) {
          const values = new Map(matching.map(row => [row, sorts.map(rule => read(row, rule.fieldId))]))
          matching.sort((left, right) => {
            for (let index = 0; index < sorts.length; index++) {
              const { fieldId, direction } = sorts[index]
              const comparison = compareCells(values.get(left)![index], values.get(right)![index], kindOf(fieldId) ?? 'text', direction)
              if (comparison) return comparison
            }
            return 0
          })
        }
        matching = matching.slice(0, view.limit)
      }
      const groupedRows = layout === 'table' || layout === 'board' || layout === 'timeline'
        ? rowsInVisibleGroups(rowsInVisibleGroups(matching, subgroup, view.boardSubgroup), groupedBy, grouping) : matching
      for (const row of groupedRows) visibleRows.add(row.id)
    }
    const rows = database.rows.flatMap(row => {
      const page = byId.get(row.pageId)
      if (!page || excluded.has(page.id) || !visibleRows.has(row.id)) return []
      const context = contextFor(row)
      related.set(row.pageId, database.id)
      return [{ ...row, cells: Object.fromEntries(fields.flatMap(field => {
        const value = row.cells[field.id]
        if (field.kind === 'relation' || computedKinds.has(field.kind)) {
          const displayed = field.kind === 'relation' ? ([...new Set(relationPageIds(value))].filter(id => included.has(id))
            .map(id => titleOf(byId.get(id))).join(', ') || undefined)
            : field.kind === 'rollup' ? undefined : recordFieldValue(field, context)
          return displayed == null ? [] : [[field.id, displayed]]
        }
        if (field.kind === 'files') return [[field.id, (Array.isArray(value) ? value : typeof value === 'string' ? [value] : []).flatMap(entry => {
          const { name, source, referenceOnly } = decodeFile(entry)
          const url = referenceOnly ? undefined : publicMedia(source)
          return url ? [JSON.stringify({ name, source: url })] : []
        })]]
        if (typeof value === 'string' && privateExternalUrl(value)) return []
        return value === undefined ? [] : [[field.id, value]]
      })) }]
    })
    const rowIds = new Set(rows.map(row => row.id))
    return [{
      id: database.id, name: database.name, titleFieldName: database.titleFieldName, titleIcon: publicIcon(database.titleIcon),
      fields: fields.map(({ targetDatabaseId: _target, pairedRelationId: _paired, rollupFieldId: _rollup, relationId: _relation, expression: _expression,
        importedRollup: _imported, rollupOperation: _operation, ...field }) => ({
        ...field, icon: publicIcon(field.icon), kind: field.kind === 'relation' || field.kind === 'id' ? 'text'
          : field.kind === 'formula' || field.kind === 'rollup' ? 'number' : field.kind,
      })),
      rows: rows.map(row => row.parentRowId && !rowIds.has(row.parentRowId) ? { ...row, parentRowId: undefined } : row),
      views: [...new Map(views.map(view => [view.id, filteredView(view, allowed)])).values()],
    }]
  })
  const publicIds = new Set([...included, ...related.keys()])
  const databaseIds = new Set(publicDatabases.map(database => database.id))

  type Inline = Extract<Page['blocks'][number]['content'], unknown[]>
  function sanitizeInline(content: Inline) {
    return content.flatMap<Inline[number]>(part => {
      if (typeof part !== 'object' || part === null) return [part]
      if (part.type === 'listvaPageLink' && part.props?.pageId && excluded.has(part.props.pageId)) return []
      if (part.type === 'listvaPageLink' && part.props?.blockId && !blockPath(byId.get(part.props.pageId ?? '')?.blocks ?? [], part.props.blockId)) return []
      if (part.type === 'listvaPageLink' && (!part.props?.pageId || !publicIds.has(part.props.pageId)))
        return part.props?.keepInline ? [] : part.content ?? []
      if (part.type === 'listvaPageLink' && part.props?.blockId) {
        const label = typeof part.content === 'string' ? part.content : part.content?.map(item => item.text).join('') ?? ''
        if (/^https?:\/\//i.test(label)) return [{ ...part, content: [{ type: 'text', text: 'Ссылка на блок', styles: {} }] }]
      }
      if (part.type === 'link') {
        if (privateExternalUrl(part.href)) return [{ type: 'text', text: 'Внешняя ссылка с ограниченным доступом', styles: {} }]
        if (part.href.startsWith('#') && excluded.has(part.href.slice(1))) return []
        const target = byId.get(part.href.slice(1))
        if (!(part.href.startsWith('#') ? target && publicIds.has(target.id) : /^(https?:\/\/|mailto:|tel:)/i.test(part.href))) return part.content
      }
      return [part]
    })
  }
  function sanitize(blocks: Page['blocks'], allowDatabases: boolean): Page['blocks'] {
    return blocks.flatMap<Page['blocks'][number]>(block => {
      if (block.type === 'listvaHtmlWidget') return [{ id: block.id, type: 'paragraph', content: HTML_WIDGET_PRIVATE,
        children: block.children && sanitize(block.children, allowDatabases) }]
      if (block.type === 'listvaCalendar') return [{ id: block.id, type: 'paragraph', content: 'Google Календарь доступен в личном пространстве.' }]
      if (block.type === 'listvaDrive') return [{
        id: block.id, type: 'paragraph', content: 'Документ Google Диска доступен в личном пространстве.',
      }]
      if (block.type === 'listvaLiveEmbed' && block.props?.service !== 'spotify') return [{
        id: block.id, type: 'paragraph', content: 'Файл доступен в рабочем пространстве.',
      }]
      if (block.props && 'url' in block.props && privateExternalUrl(block.props.url)) return [{
        id: block.id, type: 'paragraph', content: 'Внешняя ссылка с ограниченным доступом.',
      }]
      const props: Record<string, unknown> = { ...block.props }
      if (block.type === 'listvaLiveEmbed') props.url = liveServiceLink(block.props?.service ?? '', block.props?.url ?? '')?.original ?? ''
      if (block.type === 'listvaSubpage' && (!block.props?.pageId || !publicIds.has(block.props.pageId))) return []
      if (block.type === 'listvaDatabase' && (!allowDatabases || !block.props?.databaseId || !databaseIds.has(block.props.databaseId))) return []
      if (block.type === 'listvaBookmark') {
        props.url = bookmarkUrl(block.props?.url ?? '')?.href ?? ''
        props.image = publicMedia(previewImage(block.props?.image ?? '')) ?? ''
      } else if ('url' in props) props.url = publicMedia(props.url) ?? ''
      if (block.type === 'listvaSynced') delete props.syncId
      if ('icon' in props) props.icon = publicIcon(typeof props.icon === 'string' ? props.icon : undefined) ?? 'file'
      const raw = block.content
      const content = Array.isArray(raw) ? sanitizeInline(raw)
        : raw && typeof raw === 'object' && raw.type === 'tableContent' ? {
          ...raw, rows: raw.rows.map(row => ({ ...row, cells: row.cells.map(cell => {
            if (typeof cell === 'object' && !Array.isArray(cell) && 'content' in cell) {
              return { ...cell, content: Array.isArray(cell.content) ? sanitizeInline(cell.content) : cell.content }
            }
            return { type: 'tableCell' as const, content: Array.isArray(cell) ? sanitizeInline(cell) : [cell] }
          }) })),
        } : raw
      return [{ ...block, props, content, children: block.children && sanitize(block.children, allowDatabases) } as Page['blocks'][number]]
    })
  }
  return {
    version: 2, selectionVersion: selected ? 1 : undefined, visibilityVersion: SHARE_VISIBILITY_VERSION, revision, syncId: crypto.randomUUID(), root, presentation, databases: publicDatabases,
    pages: [...publicIds].map(id => {
      const page = byId.get(id)!
      const allowDatabases = included.has(id)
      const linkedViews = allowDatabases && page.linkedViews ? Object.fromEntries(Object.entries(page.linkedViews)
        .flatMap(([databaseId, views]) => {
          const fields = fieldIdsByDatabase.get(databaseId)
          return fields ? [[databaseId, views.map(view => filteredView(view, fields))]] : []
        })) : undefined
      return { id, title: page.title, icon: allowDatabases ? publicIcon(page.icon) ?? 'file' : 'file',
        cover: allowDatabases ? publicMedia(page.cover) : undefined,
        coverPosition: allowDatabases && publicMedia(page.cover) ? page.coverPosition : undefined,
        parentId: id !== root && page.parentId && included.has(page.parentId) ? page.parentId : null,
        fullWidth: page.fullWidth, smallText: page.smallText, font: page.font, databaseIds: [], linkedViews,
        blocks: allowDatabases ? sanitize(page.blocks, true) : [],
      }
    }),
  }
}

function filteredView(view: NonNullable<Database['views']>[number], fields: Set<string>) {
  const keep = (rule: { fieldId: string }) => fields.has(rule.fieldId)
  const columnCalculations = view.columnCalculations && Object.fromEntries(
    Object.entries(view.columnCalculations).filter(([id]) => fields.has(id)),
  )
  const boardGroup = view.boardGroup?.fieldId && fields.has(view.boardGroup.fieldId) ? view.boardGroup : undefined
  const boardSubgroup = view.boardSubgroup?.fieldId && fields.has(view.boardSubgroup.fieldId) ? view.boardSubgroup : undefined
  const filterGroups = view.filterGroups?.flatMap(group => {
    const rules = group.rules.filter(keep)
    return rules.length ? [{ ...group, rules }] : []
  })
  const allowedField = (id?: string) => id && fields.has(id) ? id : undefined
  return {
    ...view, filters: filterRules(view).filter(keep), filter: undefined, filterGroups, columnCalculations, boardGroup, boardSubgroup,
    sorts: view.sorts?.filter(keep), sort: view.sort && keep(view.sort) ? view.sort : undefined,
    displayFieldId: allowedField(view.displayFieldId), endFieldId: view.endFieldId === '' ? '' : allowedField(view.endFieldId),
    metricFieldId: allowedField(view.metricFieldId), calendarColorFieldId: view.calendarColorFieldId === '' ? '' : allowedField(view.calendarColorFieldId),
    hiddenFieldIds: view.hiddenFieldIds?.filter(id => fields.has(id)),
    fieldOrder: view.fieldOrder?.filter(id => fields.has(id)), pinnedFieldIds: view.pinnedFieldIds?.filter(id => fields.has(id)),
    columnWidths: view.columnWidths && Object.fromEntries(Object.entries(view.columnWidths).filter(([id]) => fields.has(id))),
  }
}

function publicIcon(value?: string) {
  if (value?.startsWith('image:')) {
    const image = publicMedia(value.slice(6))
    return image ? 'image:' + image : undefined
  }
  return value
}
