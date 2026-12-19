import { createRoot } from 'react-dom/client'
import { flushSync } from 'react-dom'
import type { ReactNode } from 'react'
import { MediaScope } from './PageMedia'
import type { Page, Workspace } from './model'
import { exportPages, fileName, hiddenExportRecordFields, packExportZip, type PageExportState } from './pageExport'
import { snapshotPage } from './pageExportSnapshot'
import type { ExportProgress } from './pageExportTasks'

const nextFrame = () => new Promise<void>(resolve => requestAnimationFrame(() => resolve()))

function stylesheet() {
  function css(rules: CSSRuleList): string {
    return [...rules].map(rule => {
      if (rule instanceof CSSMediaRule) return matchMedia(rule.conditionText).matches ? css(rule.cssRules) : ''
      if (rule instanceof CSSImportRule) return rule.styleSheet ? fromSheet(rule.styleSheet) : ''
      return rule.cssText
    }).join('\n')
  }
  function fromSheet(sheet: CSSStyleSheet) {
    try {
      return css(sheet.cssRules).replace(/url\(\s*["']?([^)"']+)["']?\s*\)/g, (original, url: string) => {
        if (url.startsWith('#') || url.startsWith('data:')) return original
        try { return 'url("' + new URL(url, sheet.href ?? location.href).href + '")' } catch { return original }
      })
    } catch { return '' }
  }
  return [...document.styleSheets].map(fromSheet).join('\n')
}

function assetReader(unavailable: Set<string>, signal: AbortSignal) {
  const cached = new Map<string, Promise<string>>()
  return (url: string, report = true) => {
    if (!url || url.startsWith('data:')) return Promise.resolve(url)
    if (!cached.has(url)) cached.set(url, (async () => {
      try {
        const response = await fetch(url, { credentials: 'omit', signal: AbortSignal.any([signal, AbortSignal.timeout(6000)]), referrerPolicy: 'no-referrer' })
        if (!response.ok) return ''
        const blob = await response.blob()
        return new Promise<string>(resolve => {
          const reader = new FileReader()
          reader.onload = () => resolve(String(reader.result))
          reader.onerror = () => resolve('')
          reader.readAsDataURL(blob)
        })
      } catch { return '' }
    })())
    return cached.get(url)!.then(value => {
      if (!value && report) unavailable.add(url)
      return value
    })
  }
}

async function embedCss(css: string, asset: ReturnType<typeof assetReader>, math: boolean) {
  css = css.replace(/@font-face\s*\{[^}]*\}/g, rule => {
    if (!math && /KaTeX/i.test(rule)) return ''
    const preferred = /url\("[^"]+\.woff2"\)\s*format\("[^"]+"\)/.exec(rule)
    return preferred ? rule.replace(/src\s*:[^;]+;/, 'src:' + preferred[0] + ';') : rule
  })
  const urls = [...new Set([...css.matchAll(/url\("(https?:[^"]+)"\)/g)].map(match => match[1]))]
  const replacements = new Map(await Promise.all(urls.map(async url => [url, await asset(url, false)] as const)))
  return css.replace(/url\("(https?:[^"]+)"\)/g, (_, url) => replacements.get(url) ? 'url("' + replacements.get(url) + '")' : 'none')
}

async function embedImages(wrapper: HTMLElement, asset: ReturnType<typeof assetReader>) {
  await Promise.all([...wrapper.querySelectorAll<HTMLImageElement>('img[data-export-source]')].map(async image => {
    const url = image.dataset.exportSource!
    delete image.dataset.exportSource
    const inline = await asset(url)
    if (inline) image.src = inline
    else if (!image.alt) image.alt = 'Изображение'
  }))
}

function stage(width: number) {
  const element = document.createElement('div')
  element.className = 'export-stage'
  element.style.width = width + 'px'
  element.inert = true
  element.setAttribute('aria-hidden', 'true')
  document.body.append(element)
  return element
}

async function drawTile(markup: string, css: string, width: number, height: number, offset: number, size: number, imageFormat: 'image/png' | 'image/jpeg') {
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="' + width + '" height="' + size + '">' + css +
    '<foreignObject width="' + width + '" height="' + height + '" y="-' + offset + '">' + markup + '</foreignObject></svg>'
  const image = new Image()
  image.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg)
  await image.decode()
  const canvas = document.createElement('canvas')
  const scale = width > 1700 ? 1700 / width : 1
  canvas.width = Math.ceil(width * scale)
  canvas.height = Math.ceil(size * scale)
  const pen = canvas.getContext('2d', { alpha: false })
  if (!pen) throw new Error('Canvas unavailable')
  pen.fillStyle = '#fff'
  pen.fillRect(0, 0, canvas.width, canvas.height)
  pen.drawImage(image, 0, 0, canvas.width, canvas.height)
  return new Promise<Blob>((resolve, reject) => canvas.toBlob(blob => {
    canvas.width = canvas.height = 1
    if (blob) resolve(blob)
    else reject(new Error('Canvas export failed'))
  }, imageFormat, 0.91))
}

async function settle(source: HTMLElement, expand: boolean) {
  await nextFrame()
  await nextFrame()
  if (expand) {
    for (const toggle of source.querySelectorAll<HTMLButtonElement>('.bn-toggle-button[aria-expanded=false]')) toggle.click()
    source.querySelectorAll<HTMLDetailsElement>('.board-subitems,.calendar-agenda').forEach(item => { if (item instanceof HTMLDetailsElement) item.open = true })
    await nextFrame()
  }
  if (source.querySelector('[data-export-pending]')) await new Promise<void>(resolve => {
    function finish() { clearTimeout(timeout); observer.disconnect(); resolve() }
    const observer = new MutationObserver(() => { if (!source.querySelector('[data-export-pending]')) finish() })
    const timeout = setTimeout(finish, 1250)
    observer.observe(source, { childList: true, subtree: true, attributes: true, attributeFilter: ['data-export-pending'] })
  })
  const pictures = [...source.querySelectorAll('img')]
  pictures.forEach(image => { image.loading = 'eager' })
  await Promise.race([
    Promise.allSettled(pictures.map(image => image.decode())),
    new Promise(resolve => setTimeout(resolve, 750)),
  ])
}

export async function exportVisual(format: 'png' | 'pdf', workspace: Workspace, page: Page, descendants: boolean, scope: string,
  width: number, snapshot: HTMLElement | undefined, renderPage: (page: Page, mode: 'current' | 'full') => ReactNode,
  current: boolean, state: PageExportState | undefined, signal: AbortSignal, report: (progress: ExportProgress) => void, filename = page.title) {
  signal.throwIfAborted()
  const unavailable = new Set<string>()
  const readAsset = assetReader(unavailable, signal)
  const pages = descendants ? exportPages(workspace, page, true, state) : [{ id: page.id, path: fileName(page.title) }]
  const byId = new Map(workspace.pages.map(item => [item.id, item]))
  byId.set(page.id, page)
  const recordDatabases = new Map<string, Workspace['databases'][number]>()
  if (current && state) for (const database of workspace.databases) for (const row of database.rows) {
    if (!recordDatabases.has(row.pageId)) recordDatabases.set(row.pageId, database)
  }
  const renderStage = stage(width)
  const measureStage = stage(width)
  const render = createRoot(renderStage)
  const sheets = stylesheet()
  const styles = new Map<boolean, Promise<string>>()
  const captures: { name: string; blob: Blob; width: number; height: number }[] = []
  const serializer = new XMLSerializer()
  try {
    for (const [index, item] of pages.entries()) {
      signal.throwIfAborted()
      const source = byId.get(item.id)
      if (!source) continue
      const database = recordDatabases.get(source.id)
      const host = database ? { ...source, hiddenPropertyIds: [...hiddenExportRecordFields(source, database, state)] } : source
      report({ page: index + 1, total: pages.length })
      let wrapper = item.id === page.id ? snapshot : undefined
      if (!wrapper) {
        flushSync(() => render.render(<MediaScope.Provider value={scope}>
          <div className="app-shell export-surface" key={host.id}>{renderPage(host, current ? 'current' : 'full')}</div>
        </MediaScope.Provider>))
        const rendered = renderStage.querySelector<HTMLElement>('.main-shell')
        if (!rendered) throw new Error('Page preview missing')
        await settle(rendered, !current)
        wrapper = snapshotPage(rendered, width, current)!
      }
      await embedImages(wrapper, readAsset)
      signal.throwIfAborted()
      measureStage.replaceChildren(wrapper)
      const bounds = wrapper.getBoundingClientRect()
      const height = Math.max(100, Math.ceil(Math.max(bounds.height, wrapper.scrollHeight)))
      const breaks = format === 'pdf'
        ? [...new Set([...wrapper.querySelectorAll<HTMLElement>('.bn-block-outer,tr,.board-card,.view-record,.page-cover,.child-page')]
          .map(element => Math.ceil(element.getBoundingClientRect().bottom - bounds.top)).filter(y => y > 0 && y < height))]
          .sort((a, b) => a - b)
        : []
      wrapper.remove()
      const math = !!wrapper.querySelector('.katex')
      if (!styles.has(math)) styles.set(math, embedCss(sheets, readAsset, math))
      const style = document.createElementNS('http://www.w3.org/2000/svg', 'style')
      style.textContent = await styles.get(math)!
      const css = serializer.serializeToString(style)
      const markup = serializer.serializeToString(wrapper)
      const tileHeight = format === 'pdf' ? Math.floor(width * 1.42) : 5600
      for (let offset = 0, i = 1; offset < height; i++) {
        signal.throwIfAborted()
        const end = Math.min(height, offset + tileHeight)
        const safeBreak = end < height ? breaks.filter(position => position <= end && position >= end - 80).at(-1) : undefined
        const size = (safeBreak ?? end) - offset
        const blob = await drawTile(markup, css, width, height, offset, size, format === 'png' ? 'image/png' : 'image/jpeg')
        captures.push({ name: item.path + (i > 1 ? ' · ' + i : '') + '.png', blob, width, height: size })
        offset += size
      }
    }
  } finally { render.unmount(); renderStage.remove(); measureStage.remove() }
  if (!captures.length) throw new Error('No page rendered')
  signal.throwIfAborted()
  const name = fileName(filename)
  if (format === 'pdf') {
    const { imagesPdf } = await import('./pageExportDocument')
    return { name: name + '.pdf', blob: await imagesPdf(captures), unavailable: unavailable.size }
  }
  if (captures.length === 1) return { name: name + '.png', blob: captures[0].blob, unavailable: unavailable.size }
  const entries = await Promise.all(captures.map(async capture => [capture.name, new Uint8Array(await capture.blob.arrayBuffer())]))
  return { name: name + ' — PNG.zip', blob: await packExportZip(Object.fromEntries(entries), 0), unavailable: unavailable.size }
}
