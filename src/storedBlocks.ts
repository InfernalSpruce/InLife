function object(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

function styledText(value: unknown) {
  return typeof value === 'string' || object(value) && value.type === 'text' && typeof value.text === 'string'
}

function validInline(value: unknown): boolean {
  return typeof value === 'string' || Array.isArray(value) && value.every(item => {
    if (styledText(item)) return true
    if (!object(item) || typeof item.type !== 'string' || item.type === 'text') return false
    const content = item.content
    if (item.type === 'link' && typeof item.href !== 'string') return false
    return (content === undefined && item.type !== 'link') || typeof content === 'string' ||
      Array.isArray(content) && content.every(styledText)
  })
}

function validContent(value: unknown): boolean {
  if (value === undefined || validInline(value)) return true
  return object(value) && value.type === 'tableContent' &&
    Array.isArray(value.rows) && value.rows.every(row => object(row) && Array.isArray(row.cells) &&
      row.cells.every(cell => validInline(cell) || object(cell) && cell.type === 'tableCell' && validInline(cell.content)))
}

export function validStoredCells(value: unknown): boolean {
  return object(value) && Object.values(value).every(cell => cell === null || typeof cell === 'string' ||
    typeof cell === 'boolean' || typeof cell === 'number' && Number.isFinite(cell) ||
    Array.isArray(cell) && cell.every(item => typeof item === 'string'))
}

export function validStoredRecordTemplates(items: unknown, schema: object): boolean {
  const ids = new Set<string>()
  return Array.isArray(items) && items.every(template => {
    if (!template || typeof template.id !== 'string' || !template.id || ids.has(template.id) ||
        typeof template.name !== 'string' || typeof template.title !== 'string' ||
        !validStoredCells(template.cells) ||
        !validStoredBlocks(template.blocks, schema)) return false
    ids.add(template.id)
    return true
  })
}

export function validStoredBlocks(items: unknown, schema: object, depth = 0): boolean {
  return depth <= 120 && Array.isArray(items) && items.every(block =>
    !!block && typeof block === 'object' && !Array.isArray(block) &&
    (block.id === undefined || typeof block.id === 'string') &&
    (block.type === undefined || typeof block.type === 'string' && Object.hasOwn(schema, block.type)) &&
    validContent(block.content) &&
    (block.children === undefined || validStoredBlocks(block.children, schema, depth + 1)))
}
