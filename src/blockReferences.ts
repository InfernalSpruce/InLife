import type { Page } from './model'

export function blockPath(blocks: Page['blocks'], id: string): number[] | undefined {
  for (let i = 0; i < blocks.length; i++) {
    if (blocks[i].id === id) return [i]
    const path = blocks[i].children && blockPath(blocks[i].children!, id)
    if (path) return [i, ...path]
  }
}

function textOf(value: unknown): string {
  if (typeof value === 'string') return value
  if (Array.isArray(value)) return value.map(textOf).join('')
  if (!value || typeof value !== 'object') return ''
  if ('text' in value) return textOf(value.text)
  if ('content' in value) return textOf(value.content)
  if ('rows' in value) return textOf(value.rows)
  if ('cells' in value) return textOf(value.cells)
  return ''
}

export function blockReferenceLabel(block: Page['blocks'][number]) {
  const text = textOf(block.content).trim().replace(/\s+/g, ' ')
  const words = text.split(' ')
  const label = words.slice(0, 7).join(' ').slice(0, 80)
  return label ? label + (label.length < text.length ? '…' : '') : 'Блок'
}

export function blockReferenceUrl(pageUrl: string, blockId: string) {
  const url = new URL(pageUrl, location.href)
  url.searchParams.set('block', blockId)
  return url.href
}

export function resolveBlockReference(raw: string, getPage: (id: string) => Page | undefined, pageHref: (id: string) => string) {
  try {
    const url = new URL(raw)
    const pageId = decodeURIComponent(url.hash.slice(1))
    const blockId = url.searchParams.get('block')
    if (!pageId || !blockId || url.username || url.password) return
    const own = new URL(pageHref(pageId), typeof location === 'undefined' ? undefined : location.href)
    if (own.origin !== url.origin || own.pathname !== url.pathname ||
      own.searchParams.get('space') !== url.searchParams.get('space') ||
      own.searchParams.get('copy') !== url.searchParams.get('copy')) return
    const page = getPage(pageId)
    if (!page || page.trashed) return
    const find = (blocks: Page['blocks']): Page['blocks'][number] | undefined => {
      for (const block of blocks) {
        if (block.id === blockId) return block
        const child = block.children && find(block.children)
        if (child) return child
      }
    }
    const block = find(page.blocks)
    if (block) return { pageId, blockId, label: blockReferenceLabel(block) }
  } catch { }
}
