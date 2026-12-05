import type { Page } from './model'

export type DropPosition = 'before' | 'inside' | 'after'
export const pageDragType = 'application/x-inlife-page'

export function canNestPage(pages: Page[], source: string, parent: string | null) {
  const byId = new Map(pages.map(page => [page.id, page]))
  if (!byId.has(source) || byId.get(source)?.trashed) return false
  const visited = new Set([source])
  while (parent) {
    if (visited.has(parent)) return false
    const page = byId.get(parent)
    if (!page || page.trashed) return false
    visited.add(parent)
    parent = page.parentId
  }
  return true
}

export function movePageInTree(pages: Page[], source: string, target: string | null, position: DropPosition) {
  const page = pages.find(item => item.id === source)
  const destination = pages.find(item => item.id === target)
  if (!page || source === target || (target && !destination)) return pages
  const parent = position === 'inside' ? target : destination?.parentId ?? null
  if (!canNestPage(pages, source, parent)) return pages
  const remaining = pages.filter(item => item.id !== source)
  const index = destination ? remaining.indexOf(destination) : remaining.length
  const at = position === 'inside' ? remaining.length : index + Number(position === 'after')
  remaining.splice(at, 0, page.parentId === parent ? page : { ...page, parentId: parent })
  return remaining
}
