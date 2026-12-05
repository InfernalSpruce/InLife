import { toBlob } from 'html-to-image'
import { exportTone } from './pageExportDocument'
import { listPrefix, tableBands, type Part, type ExportPage, type LoadImage } from './pageExport'

function node(tag: string, text?: string, css?: string) {
  const element = document.createElement(tag)
  if (text) element.textContent = text
  if (css) element.style.cssText = css
  return element
}

async function elements(parts: Part[], load: LoadImage): Promise<HTMLElement[]> {
  const output: HTMLElement[] = []
  let ordered = 0
  for (const part of parts) {
    ordered = part.kind === 'numberedListItem' ? ordered + 1 : 0
    if (part.grid?.length) {
      for (const band of tableBands(part.grid)) for (let offset = 1; offset < Math.max(2, band.length); offset += 24) {
        const table = node('table', '', 'width:100%;border-collapse:collapse;table-layout:fixed;margin:8px 0 16px;font-size:13px')
        for (const [index, row] of [band[0], ...band.slice(offset, offset + 24)].entries()) {
          const tr = node('tr')
          for (const value of row) tr.append(node(index ? 'td' : 'th', value,
            'border:1px solid #dfe3e9;padding:7px;vertical-align:top;text-align:left;overflow-wrap:anywhere;white-space:pre-wrap;' + (index ? '' : 'background:#edf0f3')))
          table.append(tr)
        }
        output.push(table)
      }
      continue
    }
    const tone = exportTone(part)
    const item = node(part.kind === 'divider' ? 'hr' : 'div', '', 'margin:0 0 8px;white-space:pre-wrap;overflow-wrap:anywhere;')
    if (tone) item.style.cssText += 'background:' + tone + ';padding:8px 12px;border-radius:6px;'
    if (part.kind === 'heading') item.style.cssText += 'font-size:' + Math.max(17, 26 - (part.level ?? 1) * 2) + 'px;font-weight:650;margin-top:12px;'
    if (part.kind === 'quote') item.style.cssText += 'border-left:3px solid #9faab8;padding-left:10px;font-style:italic;'
    if (part.kind === 'codeBlock') item.style.cssText += 'font-family:monospace;background:#edf0f3;padding:10px;'
    if (part.file) {
      const asset = part.file.image && await load(part.file.source)
      if (asset) {
        const picture = document.createElement('img')
        picture.src = asset.data
        picture.style.cssText = 'display:block;max-width:100%;max-height:520px;object-fit:contain'
        await picture.decode()
        item.append(picture)
      } else item.append(node('span', part.file.name, 'color:#315d8a'))
    } else {
      item.append(document.createTextNode(ordered ? ordered + '. ' : listPrefix[part.kind] ?? ''))
      for (const run of part.runs ?? []) item.append(node('span', run.text,
        (run.bold ? 'font-weight:700;' : '') + (run.italic ? 'font-style:italic;' : '') +
        (run.href || run.target ? 'color:#16538d;text-decoration:underline;' : run.strike ? 'text-decoration:line-through;' : run.underline ? 'text-decoration:underline;' : '') +
        (run.code ? 'font-family:monospace;' : '')))
    }
    if (part.sections) {
      const nested = node('div', '', 'margin:4px 0 0 14px')
      nested.append(...await elements(part.sections, load))
      item.append(nested)
    }
    output.push(item)
  }
  return output
}

export async function makeImages(pages: ExportPage[], load: LoadImage) {
  const images: { name: string; blob: Blob }[] = []
  const container = node('article', '', 'width:840px;padding:38px;box-sizing:border-box;background:#fff;color:#262b32;font:16px/1.5 system-ui,sans-serif')
  const stage = node('div', '', 'position:fixed;left:-10000px;top:0;pointer-events:none')
  stage.setAttribute('aria-hidden', 'true')
  stage.append(container)
  document.body.append(stage)
  try {
    for (const page of pages) {
      let index = 1
      const heading = () => node('h1', index > 1 ? page.title + ' · ' + index : page.title, 'overflow-wrap:anywhere;font-size:31px;margin:0 0 22px;line-height:1.2')
      const capture = async () => {
        const blob = await toBlob(container, { pixelRatio: 1.5, skipFonts: true, backgroundColor: '#fff' })
        if (!blob) throw new Error('Не удалось создать изображение.')
        images.push({ name: page.path + (index > 1 ? ' · ' + index : '') + '.png', blob })
        index++
      }
      container.replaceChildren(heading())
      for (const item of await elements(page.parts, load)) {
        container.append(item)
        if (container.offsetHeight > 3500 && container.children.length > 2) {
          item.remove()
          await capture()
          container.replaceChildren(heading(), item)
        }
      }
      await capture()
    }
    return images
  } finally { stage.remove() }
}
