import { listPrefix, tableBands, linkAddress, type Part, type ExportPage, type LoadImage, type Run } from './pageExport'
import type { Content, TDocumentDefinitions } from 'pdfmake/interfaces'
import type { Paragraph, Table } from 'docx'

const tones: Record<string, string> = {
  gray: '#edf0f3', brown: '#f5e9e1', red: '#fae5e3', orange: '#fbe9d8', yellow: '#faf1ce',
  green: '#e0f1e7', blue: '#e3eefb', purple: '#eee8fa', pink: '#fae7ef',
}
export const exportTone = (part: Part) => tones[part.tone ?? ''] ?? (part.kind === 'listvaCallout' ? tones.gray : undefined)
const label = (part: Part) => part.kind === 'checked' ? '[x] ' : part.kind === 'unchecked' ? '[ ] ' : part.kind === 'toggleListItem' ? '+ ' : listPrefix[part.kind] ?? ''

export async function makeDocument(format: 'pdf' | 'docx', pages: ExportPage[], image: LoadImage) {
  return format === 'pdf' ? makePdf(pages, image) : makeWord(pages, image)
}

async function makePdf(pages: ExportPage[], image: LoadImage) {
  const [{ default: pdf }, { default: fonts }] = await Promise.all([import('pdfmake/build/pdfmake'), import('pdfmake/build/vfs_fonts')])

  const ids = new Map(pages.map((page, index) => [page.id, 'export' + index]))
  const inline = (run: Run): Content => ({ text: run.text, bold: run.bold, italics: run.italic,
    decoration: run.strike ? 'lineThrough' : run.underline || run.href || run.target ? 'underline' : undefined,
    link: run.href, linkToDestination: run.target && ids.get(run.target), color: run.href || run.target ? '#17518a' : undefined })
  async function render(parts: Part[], parentTone?: string): Promise<Content[]> {
    const result: Content[] = []
    let ordered = 0
    for (const part of parts) {
      ordered = part.kind === 'numberedListItem' ? ordered + 1 : 0
      if (part.grid?.length) for (const band of tableBands(part.grid)) {
        result.push({ margin: [0, 3, 0, 9], layout: 'lightHorizontalLines', table: {
          headerRows: 1, widths: band[0].map(() => '*'), body: band.map((row, i) => row.map(text => ({
            text, bold: i === 0, fillColor: i === 0 ? '#edf0f3' : undefined, fontSize: 9,
          }))),
        } })
      } else if (part.file) {
        const asset = part.file.image && await image(part.file.source)
        if (asset) result.push({ image: asset.data, fit: [Math.min(510, asset.width), Math.min(300, asset.height)], margin: [0, 4, 0, 8] })
        else result.push({ text: part.file.name, link: linkAddress(part.file.source), italics: true, margin: [0, 0, 0, 6] })
      } else if (part.kind === 'divider') {
        result.push({ canvas: [{ type: 'line', x1: 0, y1: 0, x2: 510, y2: 0, lineColor: '#cbd2dc' }], margin: [0, 6, 0, 6] })
      } else if (part.runs?.some(run => run.text)) {
        result.push({
          text: [ordered ? ordered + '. ' : label(part), ...part.runs.map(inline)],
          fontSize: part.kind === 'heading' ? Math.max(12, 19 - (part.level ?? 1) * 2) : 11,
          bold: part.kind === 'heading', italics: part.kind === 'quote',
          background: exportTone(part) ?? parentTone, margin: [0, part.kind === 'heading' ? 8 : 0, 0, 5],
        })
      }
      if (part.sections?.length) result.push({ stack: await render(part.sections, exportTone(part) ?? parentTone), margin: [12, 0, 0, 3] })
    }
    return result
  }
  const content: Content[] = []
  for (const [index, page] of pages.entries()) {
    if (!page.fragment) content.push({ text: page.title, fontSize: 24, bold: true, id: ids.get(page.id),
      pageBreak: index ? 'before' : undefined, margin: [0, 0, 0, 14] })
    content.push(...await render(page.parts))
  }
  const definition: TDocumentDefinitions = { content, pageSize: 'A4', pageMargins: [40, 42, 40, 42],
    info: { title: pages[0].title }, defaultStyle: { font: 'Roboto', fontSize: 11, color: '#262b32', lineHeight: 1.16 } }
  return new Promise<Blob>((resolve, reject) => {
    const stream = pdf.createPdf(definition, undefined, undefined, fonts).getStream()
    const bytes: Uint8Array<ArrayBuffer>[] = []
    stream.on('error', reject)
    stream.on('data', chunk => bytes.push(new Uint8Array(chunk)))
    stream.on('end', () => resolve(new Blob(bytes, { type: 'application/pdf' })))
    stream.end()
  })
}

async function makeWord(pages: ExportPage[], image: LoadImage) {
  const docx = await import('docx')
  const { Document, Packer, TextRun, ExternalHyperlink, InternalHyperlink, Bookmark, Paragraph, HeadingLevel,
    Table, TableRow, TableCell, WidthType, ImageRun } = docx
  const ids = new Map(pages.map((page, index) => [page.id, 'export' + index]))
  const inline = (run: Run) => {
    const anchor = run.target && ids.get(run.target)
    const children = [new TextRun({ text: run.text, bold: run.bold, italics: run.italic,
      strike: run.strike, underline: run.underline ? {} : undefined, font: run.code ? 'Consolas' : undefined,
      style: run.href || anchor ? 'Hyperlink' : undefined })]
    return run.href ? new ExternalHyperlink({ link: run.href, children })
      : anchor ? new InternalHyperlink({ anchor, children }) : children[0]
  }
  const output: (Paragraph | Table)[] = []
  async function render(parts: Part[], indent = 0, parentTone?: string) {
    let ordered = 0
    for (const part of parts) {
      ordered = part.kind === 'numberedListItem' ? ordered + 1 : 0
      if (part.grid?.length) for (const band of tableBands(part.grid)) output.push(new Table({
        width: { size: 100, type: WidthType.PERCENTAGE },
        rows: band.map((row, index) => new TableRow({ tableHeader: index === 0, children: row.map(text => new TableCell({
          shading: index === 0 ? { fill: 'EDF0F3' } : undefined,
          children: [new Paragraph({ children: [new TextRun({ text, bold: index === 0 })] })],
        })) })),
      }))
      else if (part.file) {
        const asset = part.file.image && await image(part.file.source)
        const scale = asset ? Math.min(1, 600 / asset.width, 420 / asset.height) : 1
        output.push(new Paragraph({ children: asset ? [new ImageRun({ data: asset.bytes, type: 'jpg',
          transformation: { width: Math.round(asset.width * scale), height: Math.round(asset.height * scale) } })]
          : [inline({ text: part.file.name, href: linkAddress(part.file.source) })] }))
      } else if (part.kind === 'codeBlock') {
        const lines = part.runs?.map(run => run.text).join('').split('\n') ?? []
        output.push(new Paragraph({ shading: { fill: 'EDF0F3' }, indent: { left: indent + 140, right: 140 },
          children: lines.map((text, index) => new TextRun({ text, break: index ? 1 : undefined, font: 'Consolas', size: 20 })),
          spacing: { before: 150, after: 150 } }))
      } else if (part.kind === 'divider') output.push(new Paragraph({ thematicBreak: true }))
      else if (part.runs?.some(run => run.text)) {
        const tone = exportTone(part) ?? parentTone
        output.push(new Paragraph({
          children: [new TextRun({ text: ordered ? ordered + '. ' : label(part) }), ...part.runs.map(inline)],
          heading: part.kind === 'heading' ? [HeadingLevel.HEADING_2, HeadingLevel.HEADING_3, HeadingLevel.HEADING_4, HeadingLevel.HEADING_5]
            [Math.max(0, Math.min(3, (part.level ?? 1) - 1))] : undefined,
          style: part.kind === 'quote' ? 'Quote' : undefined, indent: { left: indent },
          shading: tone ? { fill: tone.slice(1) } : undefined, spacing: { after: 90 },
        }))
      }
      if (part.sections) await render(part.sections, indent + 220, exportTone(part) ?? parentTone)
    }
  }
  for (const [index, page] of pages.entries()) {
    if (!page.fragment) output.push(new Paragraph({ children: [new Bookmark({ id: ids.get(page.id)!, children: [new TextRun(page.title)] })],
      heading: HeadingLevel.HEADING_1, pageBreakBefore: index > 0 }))
    await render(page.parts)
  }
  return Packer.toBlob(new Document({ title: pages[0].title, sections: [{ children: output }] }))
}

export async function imagesPdf(images: { blob: Blob; width: number; height: number }[]) {
  const { default: pdf } = await import('pdfmake/build/pdfmake')
  const content: Content[] = []
  for (const [index, image] of images.entries()) {
    const url = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader()
      reader.onload = () => resolve(String(reader.result))
      reader.onerror = reject
      reader.readAsDataURL(image.blob)
    })
    content.push({ image: url, width: 559, pageBreak: index ? 'before' : undefined })
  }
  const fonts = { Roboto: { normal: 'Helvetica' } }
  return new Promise<Blob>((resolve, reject) => {
    const stream = pdf.createPdf({ content, pageSize: 'A4', pageMargins: [18, 18, 18, 18] }, undefined, fonts).getStream()
    const bytes: Uint8Array<ArrayBuffer>[] = []
    stream.on('error', reject)
    stream.on('data', chunk => bytes.push(new Uint8Array(chunk)))
    stream.on('end', () => resolve(new Blob(bytes, { type: 'application/pdf' })))
    stream.end()
  })
}
