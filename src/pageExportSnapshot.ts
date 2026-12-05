import type { Page } from './model'
import type { PageExportState } from './pageExport'

const unused = '[data-export-control],dialog,[popover],.topbar,.workspace-tabs,.export-notice,.notice,.restore-banner,.page-tools,.cover-button,.bn-side-menu,.block-tools,.block-menu-layer,.block-selection-box,script,iframe'
const scrollers = '.table-scroll,.board-scroll,.calendar-scroll,.timeline-scroll'

export function readPageState(source: HTMLElement, page: Page): PageExportState {
  const hidden = new Set<string>()
  const hiddenPaths = new Set<string>()
  const toggles = [...source.querySelectorAll('.bn-toggle-button')].filter(toggle => toggle.getClientRects().length && !toggle.closest('[data-export-database]'))
  const togglesById = new Map(toggles.map(toggle => [toggle.closest<HTMLElement>('.bn-block[data-id]')?.dataset.id, toggle]))
  let toggleIndex = 0
  function visit(blocks: Page['blocks'], parent: number[] = []) {
    blocks.forEach((block, index) => {
      const path = [...parent, index]
      const props = block.props as { isToggleable?: boolean } | undefined
      if ((block.type === 'toggleListItem' || block.type === 'heading' && props?.isToggleable) && block.children?.length) {
        const byId = block.id ? togglesById.get(block.id) : undefined
        const toggle = byId ?? toggles[toggleIndex]
        if (toggle?.getAttribute('aria-expanded') === 'false') {
          if (block.id) hidden.add(block.id)
          hiddenPaths.add(path.join('/'))
        }
        toggleIndex++
      }
      if (block.children?.length && !hiddenPaths.has(path.join('/'))) visit(block.children, path)
    })
  }
  visit(page.blocks)
  const databases: PageExportState['databases'] = new Map()
  for (const db of source.querySelectorAll<HTMLElement>('[data-export-database]')) {
    if (!db.getClientRects().length) continue
    const id = db.dataset.exportDatabase!
    const fields = JSON.parse(db.dataset.exportFields ?? '[]') as string[]
    const rows = [...db.querySelectorAll<HTMLElement>('[data-export-record]')]
      .filter(record => record.getClientRects().length).map(record => record.dataset.exportRecord!)
    const previous = databases.get(id)
    databases.set(id, { fields: new Set([...previous?.fields ?? [], ...fields]), rows: new Set([...previous?.rows ?? [], ...rows]) })
  }
  return { hidden, hiddenPaths, databases }
}

function transferInputs(source: HTMLElement, clone: HTMLElement) {
  const original = [...source.querySelectorAll<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>('input,textarea,select')]
  clone.querySelectorAll<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>('input,textarea,select').forEach((copy, index) => {
    const field = original[index]
    if (copy instanceof HTMLSelectElement) {
      for (const option of copy.options) option.toggleAttribute('selected', option.value === field.value)
    } else if (copy instanceof HTMLTextAreaElement) {
      copy.textContent = field.value
    } else {
      copy.setAttribute('value', field.value || copy.getAttribute('placeholder') || '')
      if (field instanceof HTMLInputElement) copy.toggleAttribute('checked', field.checked)
    }
  })
}

export function snapshotPage(source: HTMLElement, width: number, current: boolean, selection?: Set<string | undefined>) {
  const clone = source.cloneNode(true) as HTMLElement
  const originalScroll = [...source.querySelectorAll<HTMLElement>(scrollers)]
  transferInputs(source, clone)
  clone.querySelectorAll<HTMLElement>(scrollers).forEach((element, index) => {
    const offset = current ? originalScroll[index]?.scrollLeft ?? 0 : 0
    if (!offset) return
    const inner = document.createElement('div')
    inner.style.width = originalScroll[index].scrollWidth + 'px'
    inner.style.marginLeft = -offset + 'px'
    inner.append(...element.childNodes)
    element.append(inner)
  })
  clone.querySelectorAll(unused).forEach(element => element.remove())
  const images = [...clone.querySelectorAll('img')]
  const originalImages = [...source.querySelectorAll('img')].filter(image => !image.closest(unused))
  images.forEach((image, index) => {
    const url = originalImages[index]?.currentSrc || image.src
    if (url) image.dataset.exportSource = url
    image.removeAttribute('src')
    image.removeAttribute('srcset')
    image.removeAttribute('loading')
  })
  clone.querySelectorAll<HTMLElement>('[data-color-scheme],[data-mantine-color-scheme],[data-theme]').forEach(element => {
    for (const name of ['data-color-scheme', 'data-mantine-color-scheme', 'data-theme']) {
      if (element.getAttribute(name) === 'dark') element.setAttribute(name, 'light')
    }
  })
  clone.querySelectorAll('[contenteditable],[autofocus],[aria-selected=true],[data-block-selected]').forEach(element => {
    element.removeAttribute('contenteditable')
    element.removeAttribute('autofocus')
    element.removeAttribute('aria-selected')
    element.removeAttribute('data-block-selected')
  })
  if (selection) {
    const matches = [...clone.querySelectorAll<HTMLElement>('.bn-block[data-id]')]
      .filter(block => selection.has(block.dataset.id))
    const editor = matches[0]?.closest<HTMLElement>('.notes-editor')
    const root = editor?.querySelector('.bn-editor > .bn-block-group') ?? editor?.querySelector('.bn-block-group')
    if (!editor || !root) return undefined
    {
      const blocks = new Set(matches.map(block => block.closest('.bn-block-outer')).filter(node => node !== null))
      const top = [...blocks].filter(block => ![...blocks].some(candidate => candidate !== block && candidate.contains(block)))
      root.replaceChildren(...top)
      const content = document.createElement('main')
      content.className = 'content export-fragment'
      const original = editor.closest<HTMLElement>('[data-page-font]')
      if (original?.dataset.pageFont) content.dataset.pageFont = original.dataset.pageFont
      content.append(editor)
      clone.replaceChildren(content)
    }
  }
  const wrapper = document.createElement('div')
  wrapper.className = 'app-shell export-surface'
  if (current) wrapper.dataset.exportCurrent = 'true'
  wrapper.style.width = width + 'px'
  wrapper.style.setProperty('--export-width', width + 'px')
  if (source.closest('.has-side-pane') && source.closest('.export-stage') === null) wrapper.classList.add('export-split')
  wrapper.append(clone)
  return wrapper
}

