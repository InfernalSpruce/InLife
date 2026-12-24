import assert from 'node:assert/strict'
import { test } from 'node:test'
import { rolldown } from 'rolldown'
import { unzipSync, strFromU8 } from 'fflate'

test('CSV export packs files and images, deduplicates downloads, and preserves link fallback', async t => {
  const virtual = '\0export-fixture'
  const bundle = await rolldown({
    input: './src/viewCsv.ts',

    plugins: [{
      name: 'local attachment fixtures',
      resolveId: id => id === './pageExport' ? virtual : null,
      load: id => id === virtual ? `
        import { zipSync } from 'fflate'
        export const exportAttachment = (_scope, source) => globalThis.fixtureFiles.get(source)
        export const fileExtension = type => ({ 'application/pdf': '.pdf', 'image/png': '.png' })[type] ?? ''
        export const fileName = name => name
        export const linkAddress = source => source.startsWith('https://') ? source : undefined
        export const packExportZip = async files => new Blob([zipSync(files)])
      ` : null,
    }],
  })
  const { output } = await bundle.generate({ format: 'es', codeSplitting: false })
  await bundle.close()
  const code = output[0].code
  const { downloadViewCsv } = await import('data:text/javascript;base64,' + Buffer.from(code).toString('base64'))
  const files = new Map([
    ['p', new Blob(['pdf bytes'], { type: 'application/pdf' })],
    ['i', new Blob(['png bytes'], { type: 'image/png' })],
    ['x', new Blob(['unknown mime bytes'])],
  ])
  let fetched = 0
  const requested = []
  globalThis.fixtureFiles = { get(source) { requested.push(source); if (source === 'p') fetched++; return files.get(source) } }
  t.after(() => delete globalThis.fixtureFiles)
  let downloaded, dlName
  t.mock.method(URL, 'createObjectURL', blob => { downloaded = blob; return 'blob:fixture' })
  globalThis.document = { createElement: () => ({ click() { dlName = this.download } }) }
  t.after(() => delete globalThis.document)
  t.mock.method(globalThis, 'setTimeout', () => 0)
  const file = (name, source) => JSON.stringify({ name, source })
  assert.equal(await downloadViewCsv('example', [['Value', 'Files'],
    ['=1+1', [file('letter.pdf', 'p'), file('picture', 'i'), file('notes.txt', 'x')]],
    ['next', [file('again', 'p'), file('remote', 'https://example.test/missing'), file('gone', 'none')]],
    ['again', [file('different missing name', 'none')]],
    ['reference', [JSON.stringify({ name: 'Private page', source: 'https://buildin.ai/docs/example', referenceOnly: true })]]], 'local', new Set([1])), 1)
  assert.equal(fetched, 1)
  assert.equal(dlName, 'example.zip')
  const entries = unzipSync(new Uint8Array(await downloaded.arrayBuffer()))
  assert.equal(strFromU8(entries['Вложения/1 — letter.pdf']), 'pdf bytes')
  assert.equal(strFromU8(entries['Вложения/2 — picture.png']), 'png bytes')
  assert.equal(strFromU8(entries['Вложения/3 — notes.txt']), 'unknown mime bytes')
  const csv = strFromU8(entries['example.csv'])
  assert.match(csv, /"'=1\+1"/)
  assert.match(csv, /Вложения\/1 — letter\.pdf\nhttps:\/\/example\.test\/missing\ngone/)
  assert.match(csv, /different missing name/)
  assert.match(csv, /https:\/\/buildin\.ai\/docs\/example/)
  assert.ok(!requested.includes('https://buildin.ai/docs/example'))
})

test('export keeps its fallback if the connection breaks while reading an attachment body', async t => {
  const virtual = '\0fake-export-storage'
  const bundle = await rolldown({
    input: './src/pageExport.ts',
    plugins: [{
      name: 'no local storage in export fixture',
      resolveId: request => request === './storage' ? virtual : null,
      load: id => id === virtual ? 'export const attachmentParts = () => { throw new Error("Unexpected attachment read") }' : null,
    }],
  })
  const { output } = await bundle.generate({ format: 'es', codeSplitting: false })
  await bundle.close()
  const { exportAttachment } = await import('data:text/javascript;base64,' + Buffer.from(output[0].code).toString('base64'))
  t.mock.method(globalThis, 'fetch', async () => ({ ok: true, blob: async () => { throw new Error('test connection interrupted') } }))
  assert.equal(await exportAttachment('local', 'https://example.test/attachment'), undefined)
})

test('Markdown export retains styled internal and external links inside ordinary tables', async () => {
  const virtual = '\0fake-markdown-export-storage'
  const bundle = await rolldown({
    input: './src/pageExport.ts',
    plugins: [{
      name: 'no local storage in export fixture',
      resolveId: request => request === './storage' ? virtual : null,
      load: id => id === virtual ? 'export const attachmentParts = () => { throw new Error("Unexpected attachment read") }' : null,
    }],
  })
  const { output } = await bundle.generate({ format: 'es', codeSplitting: false })
  await bundle.close()
  const { exportFile, fileName } = await import('data:text/javascript;base64,' + Buffer.from(output[0].code).toString('base64'))
  const long = 'a'.repeat(99) + '🚀'
  assert.doesNotThrow(() => encodeURI(fileName(long)))
  assert.equal(fileName('CON.pdf'), '_CON.pdf')
  assert.equal(fileName('Archive\uD83D'), 'Archive-')
  const rich = (text, styles = {}) => ({ type: 'text', text, styles })
  const cell = content => ({ type: 'tableCell', content })
  const table = { type: 'table', content: { type: 'tableContent', rows: [
    { cells: [cell([rich('Lesson')]), cell([rich('Guide')])] },
    { cells: [cell([{ type: 'listvaPageLink', props: { pageId: 'target' }, content: [rich('Open lesson', { bold: true })] }]),
      cell([{ type: 'link', href: 'https://example.test/guide|2026', content: [rich('Manual', { italic: true })] }])] },
  ] } }
  const root = { id: 'root', title: 'Course', parentId: null, databaseIds: [], blocks: [table] }
  const target = { id: 'target', title: 'Lesson', parentId: 'root', databaseIds: [], blocks: [] }
  const result = await exportFile('md', { schema: 1, pages: [root, target], databases: [] }, root, true, 'fixture', undefined, true)
  const exported = unzipSync(new Uint8Array(await result.blob.arrayBuffer()))
  const rootDocument = strFromU8(exported['1 — Course.md'])
  assert.match(rootDocument, /\| \[\*\*Open lesson\*\*\]\(<1%20%E2%80%94%20Course\/2%20%E2%80%94%20Lesson\.md>\) \| \[\*Manual\*\]\(<https:\/\/example\.test\/guide%7C2026>\) \|/)
  assert.equal((rootDocument.match(/Open lesson/g) ?? []).length, 1)
  assert.ok(exported['1 — Course/2 — Lesson.md'])
})

test('exporting a visible database view does not include hidden attachments or properties from its records', async () => {
  const virtual = '\0fake-visible-export-storage'
  const bundle = await rolldown({
    input: './src/pageExport.ts',
    plugins: [{
      name: 'only data needed for visible export',
      resolveId: request => request === './storage' ? virtual : null,
      load: id => id === virtual ? 'export const attachmentParts = () => { throw new Error("Unexpected attachment read") }' : null,
    }],
  })
  const { output } = await bundle.generate({ format: 'es', codeSplitting: false })
  await bundle.close()
  const { exportPages } = await import('data:text/javascript;base64,' + Buffer.from(output[0].code).toString('base64'))
  const root = { id: 'root', title: 'Folder', parentId: null, databaseIds: ['db'], blocks: [] }
  const record = { id: 'r', title: 'Record', parentId: null, databaseIds: [], blocks: [{ type: 'paragraph', content: 'Visible body' }] }
  const filtered = { ...record, id: 'filtered', parentId: 'root', title: 'Private row',
    blocks: [{ type: 'paragraph', content: 'hidden-fixture-body' }] }
  const workspace = { schema: 1, pages: [root, record, filtered], databases: [{ id: 'db', name: 'Records', fields: [
    { id: 'name', kind: 'text', name: 'Visible field' },
    { id: 'notes', kind: 'text', name: 'Hidden field' },
    { id: 'files', kind: 'files', name: 'Hidden attachment field' },
  ], rows: [{ id: 'row', pageId: record.id, cells: { name: 'Visible value', notes: 'hidden-fixture-value',
    files: [JSON.stringify({ name: 'hidden-fixture.pdf', source: 'listva-file:hidden-fixture' })] } },
    { id: 'filtered-row', pageId: filtered.id, cells: { name: 'hidden-fixture-row' } }] }] }
  const state = { hidden: new Set(), hiddenPaths: new Set(), databases: new Map([['db', { fields: new Set(['name']), rows: new Set(['r']) }]]) }
  const outputText = JSON.stringify(exportPages(workspace, root, true, state))
  assert.ok(!outputText.includes('hidden-fixture'))
  assert.match(outputText, /Visible body/)
  assert.match(outputText, /Visible value/)
  assert.match(JSON.stringify(exportPages(workspace, root, true)), /hidden-fixture.pdf/)
})

test('Markdown export does not reinterpret literal paragraph prefixes as structural blocks', async () => {
  const virtual = '\0literal-markdown-storage'
  const bundle = await rolldown({ input: './src/pageExport.ts', plugins: [{
    name: 'literal markdown fixture', resolveId: request => request === './storage' ? virtual : null,
    load: id => id === virtual ? 'export const attachmentParts = () => { throw new Error("Unexpected attachment read") }' : null,
  }] })
  const { output } = await bundle.generate({ format: 'es', codeSplitting: false })
  await bundle.close()
  const { exportFile } = await import('data:text/javascript;base64,' + Buffer.from(output[0].code).toString('base64'))
  const raw = ['# не заголовок', '- не список', '+ не список', '1. не список', '2) не список', '---', 'обычный текст']
  const page = { id: 'p', title: 'План', parentId: null, databaseIds: [], blocks: [
    ...raw.map(content => ({ type: 'paragraph', content })), { type: 'heading', props: { level: 1 }, content: 'Заголовок' },
    { type: 'bulletListItem', content: 'Список' }, { type: 'numberedListItem', content: 'Номер' }, { type: 'divider' },
  ] }
  const result = await exportFile('md', { schema: 1, pages: [page], databases: [] }, page, false, 'fixture')
  const markdown = await result.blob.text()
  assert.ok(markdown.includes('\\# не заголовок\n\n\\- не список\n\n\\+ не список\n\n1\\. не список\n\n2\\) не список\n\n\\---\n\nобычный текст'))
  assert.ok(markdown.includes('## Заголовок\n\n- Список\n\n1. Номер\n\n---'))
})
