import type { Cell } from './model'
import { strToU8 } from 'fflate'
import { decodeFile } from './fieldValues'

export function csvDocument(rows: (Cell | undefined)[][]) {
  function quote(value: Cell | undefined) {
    if (typeof value === 'number' && Number.isFinite(value)) return String(value)
    const text = Array.isArray(value) ? value.join('; ') : value === true ? 'Да' : value === false ? 'Нет' : String(value ?? '')
    const safe = /^[\s\uFEFF]*[=+\-@＝＋－＠]|^[\t\r\n]/u.test(text) ? "'" + text : text
    return '"' + safe.replace(/"/g, '""') + '"'
  }
  return '\uFEFF' + rows.map(row => row.map(quote).join(',')).join('\r\n') + '\r\n'
}

export async function downloadViewCsv(name: string, rows: (Cell | undefined)[][], scope: string, fileColumns: Set<number>) {
  const { exportAttachment, fileExtension, fileName, linkAddress, packExportZip } = await import('./pageExport')
  const files: Record<string, Uint8Array> = Object.create(null)
  const referenced = new Map<string, string | undefined>()
  let missed = 0
  let packed = 0
  const values = rows.map(row => [...row])
  for (const row of values.slice(1)) for (const index of fileColumns) {
    const stored = row[index]
    const entries = Array.isArray(stored) ? stored : typeof stored === 'string' && stored ? [stored] : []
    const refs: string[] = []
    for (const entry of entries) {
      const { name, source, referenceOnly } = decodeFile(entry)
      if (referenceOnly) { refs.push(linkAddress(source) ?? name); continue }
      if (referenced.has(source)) { refs.push(referenced.get(source) ?? name); continue }
      const blob = await exportAttachment(scope, source, undefined, true)
      if (blob) {
        const ext = fileExtension(blob.type)
        const base = fileName(name)
        const path = 'Вложения/' + (++packed) + ' — ' + base + (ext && !base.toLowerCase().endsWith(ext) ? ext : '')
        files[path] = new Uint8Array(await blob.arrayBuffer())
        referenced.set(source, path)
        refs.push(path)
      } else {
        const href = linkAddress(source)
        if (!href) missed++
        referenced.set(source, href)
        refs.push(href ?? name)
      }
    }
    row[index] = refs.join('\n')
  }
  const csv = csvDocument(values)
  const basename = fileName(name)
  const extension = Object.keys(files).length ? '.zip' : '.csv'
  const blob = extension === '.zip' ? await packExportZip({ ...files, [basename + '.csv']: strToU8(csv) })
    : new Blob([csv], { type: 'text/csv;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = basename + extension
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 30_000)
  return missed
}
