import type { Page } from './model'

export function pageBranch(pages: Iterable<Page>, root: string) {
  const children = new Map<string, Page[]>()
  for (const page of pages) if (page.parentId) {
    const siblings = children.get(page.parentId) ?? []
    siblings.push(page)
    children.set(page.parentId, siblings)
  }
  const seen = new Set([root])
  const result: { page: Page; parentId: string; depth: number }[] = []
  const stack = (children.get(root) ?? []).slice().reverse().map(page => ({ page, parentId: root, depth: 0 }))
  while (stack.length) {
    const node = stack.pop()!
    if (seen.has(node.page.id)) continue
    seen.add(node.page.id)
    result.push(node)
    const descendants = children.get(node.page.id) ?? []
    for (let index = descendants.length - 1; index >= 0; index--) {
      stack.push({ page: descendants[index], parentId: node.page.id, depth: node.depth + 1 })
    }
  }
  return result
}
