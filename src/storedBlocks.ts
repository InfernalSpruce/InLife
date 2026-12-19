export function validStoredRecordTemplates(items: unknown, schema: object): boolean {
  const ids = new Set<string>()
  return Array.isArray(items) && items.every(template => {
    if (!template || typeof template.id !== 'string' || !template.id || ids.has(template.id) ||
        typeof template.name !== 'string' || typeof template.title !== 'string' ||
        !template.cells || typeof template.cells !== 'object' || Array.isArray(template.cells) ||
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
    (block.children === undefined || validStoredBlocks(block.children, schema, depth + 1)))
}
