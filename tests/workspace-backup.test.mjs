import assert from 'node:assert/strict'
import { test } from 'node:test'
import { rolldown } from 'rolldown'
import { strToU8, unzipSync, zipSync } from 'fflate'

const image = 'listva-file:img-fixture'
const pdf = 'listva-chunks:' + 'a'.repeat(64) + ':2:application%2Fpdf'
const text = 'second fixture payload'
const original = { schema: 1, pages: [
  { id: 'root', title: 'Папка', parentId: null, databaseIds: ['db'], cover: image,
    blocks: [{ type: 'listvaSynced', props: { syncId: 'sync-fixture' }, children: [{ type: 'file', props: { url: pdf, name: 'План.pdf' } }] }] },
  { id: 'child', title: 'Запись', parentId: 'root', databaseIds: [], icon: 'image:' + image, blocks: [{ type: 'paragraph', content: 'Текст' }] },
], databases: [{ id: 'db', name: 'Задачи',
  fields: [{ id: 'files', name: 'Файлы', kind: 'files' }, { id: 'relation', name: 'Связь', kind: 'relation', targetDatabaseId: 'db' }],
  rows: [{ id: 'row', pageId: 'child', cells: { files: [JSON.stringify({ name: 'План.pdf', source: pdf })], relation: ['child'] } }],
}] }

let fixtureModule = 0
async function moduleFor(input, mock, configure) {
  const bundle = await rolldown({ input, plugins: [{
    name: 'isolated-backup-fixture',
    resolveId: id => Object.hasOwn(mock, id) ? '\0' + id : null,
    load: id => mock[id.slice(1)] ?? null,
    transform: configure,
  }] })
  try {
    const { output } = await bundle.generate({ format: 'es', intro: 'import.meta.env = {}' })
    return await import('data:text/javascript;base64,' + Buffer.from(output[0].code).toString('base64') + '#fixture-' + ++fixtureModule)
  } finally { await bundle.close() }
}

const mock = {
  './storage': `export const ATTACHMENT_PREFIX = 'listva-file:';
    export const attachmentParts = (scope, value) => globalThis.backupFixture.parts(scope, value);
    export const saveRestoredCopy = (...args) => globalThis.backupFixture.save(...args);`,
  './editorSchema': `export const editorSchema = { blockSchema: { listvaSynced: {}, file: {}, paragraph: {} } };`,
}
let packageCode

async function fixture(t) {
  const writes = []
  globalThis.backupFixture = {
    parts(scope, value) {
      assert.equal(scope, 'fixture-local')
      if (value === image) return { mime: 'image/png', count: 1, read: async () => new Blob(['image-bytes']) }
      assert.equal(value, pdf)
      return { mime: 'application/pdf', count: 2, read: async index => new Blob([index ? text : '%PDF-1.7 ']) }
    },
    save(copy, document, files) { writes.push({ copy, document, files }) },
  }
  t.after(() => delete globalThis.backupFixture)
  packageCode ??= await moduleFor('./src/workspaceBackup.ts', mock)
  return { ...packageCode, writes }
}

async function archiveOf(exportBackup, document = original) {
  const chunks = []
  const writer = new WritableStream({ write: bytes => { chunks.push(bytes.slice()) } }).getWriter()
  const metadata = await exportBackup(document, 'fixture-local', writer, () => {}, new AbortController().signal)
  return { file: new File(chunks, 'workspace.zip'), metadata }
}

test('round trip preserves nesting, internal relations, sync IDs and attachment bytes', async t => {
  const { exportBackup, inspectBackup, restoreBackup, writes } = await fixture(t)
  const { file, metadata } = await archiveOf(exportBackup)
  assert.equal(metadata.attachments.length, 2, 'shared attachment is stored only once')
  const inspection = await inspectBackup(file, new AbortController().signal)
  assert.deepEqual(inspection.document, original)
  const copy = await restoreBackup(inspection, () => {}, new AbortController().signal)
  const saved = writes[0]
  assert.equal(writes.length, 1)
  assert.ok(copy.id.startsWith('copy-'))
  assert.equal(saved.copy, copy)
  assert.equal(saved.document.pages[1].parentId, 'root')
  assert.equal(saved.document.pages[0].blocks[0].props.syncId, 'sync-fixture')
  const restoredImage = saved.document.pages[0].cover
  const restoredPdf = saved.document.pages[0].blocks[0].children[0].props.url
  assert.notEqual(restoredImage, image)
  assert.equal(saved.document.pages[1].icon, 'image:' + restoredImage)
  assert.equal(await saved.files.get(restoredImage.slice('listva-file:'.length)).text(), 'image-bytes')
  assert.equal(await saved.files.get(restoredPdf.slice('listva-file:'.length)).text(), '%PDF-1.7 ' + text)
  const row = saved.document.databases[0].rows[0]
  assert.deepEqual(row.cells.relation, ['child'])
  assert.deepEqual(JSON.parse(row.cells.files[0]), { name: 'План.pdf', source: restoredPdf })
  assert.equal(original.pages[0].cover, image)
})

test('corrupt last attachment or cancellation just before saving creates no copy', async t => {
  const { exportBackup, inspectBackup, restoreBackup, writes } = await fixture(t)
  const { file } = await archiveOf(exportBackup)
  const bytes = Buffer.from(await file.arrayBuffer())
  const offset = bytes.indexOf(text)
  assert.ok(offset > 0)
  bytes[offset] ^= 1
  const broken = await inspectBackup(new File([bytes], 'broken.zip'), new AbortController().signal)
  await assert.rejects(restoreBackup(broken, () => {}, new AbortController().signal), /Контрольная сумма/)
  assert.equal(writes.length, 0)
  const valid = await inspectBackup(file, new AbortController().signal)
  const cancel = new AbortController()
  await assert.rejects(restoreBackup(valid, (done, total) => { if (done === total) cancel.abort() }, cancel.signal), { name: 'AbortError' })
  assert.equal(writes.length, 0)
})

test('cancellation during the final output write aborts the backup instead of closing it', async t => {
  const { exportBackup } = await fixture(t)
  const cancel = new AbortController()
  let aborted = false, closed = false, interrupted = false
  const writer = new WritableStream({
    write(bytes) {
      if (Buffer.from(bytes).indexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06])) >= 0) {
        interrupted = true
        cancel.abort()
      }
    },
    close() { closed = true },
    abort() { aborted = true },
  }).getWriter()
  await assert.rejects(exportBackup(original, 'fixture-local', writer, () => {}, cancel.signal), { name: 'AbortError' })
  assert.deepEqual({ aborted, closed, interrupted }, { aborted: true, closed: false, interrupted: true })
})

test('export refuses workspaces beyond the same limit used by restoration', async () => {
  const smallLimit = await moduleFor('./src/workspaceBackup.ts', mock, (code, id) => id.endsWith('workspaceBackup.ts')
    ? code.replace('const DOCUMENT_LIMIT = 128 * 1024 * 1024', 'const DOCUMENT_LIMIT = 30')
    : null)
  let written = 0, aborted = false
  const writer = new WritableStream({ write() { written++ }, abort() { aborted = true } }).getWriter()
  await assert.rejects(smallLimit.exportBackup(original, 'fixture-local', writer, () => {}, new AbortController().signal), /превышает 128 МБ/)
  assert.equal(written, 0)
  assert.equal(aborted, true)
})

test('backup with an emoji at the attachment filename limit can be reopened', async t => {
  const { exportBackup, inspectBackup } = await fixture(t)
  const longName = 'a'.repeat(119) + '🚀.pdf'
  const document = structuredClone(original)
  document.pages[0].blocks[0].children[0].props.name = longName
  document.databases[0].rows[0].cells.files = [JSON.stringify({ name: longName, source: pdf })]
  const { file } = await archiveOf(exportBackup, document)
  const inspected = await inspectBackup(file, AbortSignal.timeout(1000))
  assert.equal(inspected.metadata.attachments.length, 2)
  assert.equal(inspected.document.pages[0].blocks[0].children[0].props.name, longName)
})

test('failed attachment write aborts the same real storage transaction as the copy and index', async t => {
  const failure = new DOMException('Test quota rejection', 'QuotaExceededError')
  const attemptedWrites = []
  let rolledBack = false, persisted = false
  const workspaceStore = {
    put: (_value, id) => attemptedWrites.push(id),
    get: () => { throw new Error('Should not reach the copy index') },
  }
  const transaction = {
    objectStore: store => store === 'workspaces' ? workspaceStore : { put: () => { throw failure } },
    abort() {
      rolledBack = true
      attemptedWrites.length = 0
      queueMicrotask(() => transaction.onabort())
    },
  }
  globalThis.indexedDB = {
    open() {
      const request = { result: { transaction: (names, mode) => {
        assert.deepEqual(names, ['workspaces', 'attachments'])
        assert.equal(mode, 'readwrite')
        queueMicrotask(() => { if (!rolledBack) { persisted = true; transaction.oncomplete() } })
        return transaction
      } } }
      queueMicrotask(() => request.onsuccess())
      return request
    },
  }
  t.after(() => delete globalThis.indexedDB)
  const { saveRestoredCopy } = await moduleFor('./src/storage.ts', {
    '@supabase/supabase-js': 'export const createClient = () => { throw new Error("Unexpected cloud access") }',
    './cloudConfiguration': 'export const isNativeAndroid = false, readCloudProject = () => null',
  })
  await assert.rejects(saveRestoredCopy({ id: 'copy-test', createdAt: '', pages: 2 },
    original, new Map([['file', new Blob(['file'])]]), new AbortController().signal), { name: 'QuotaExceededError' })
  assert.equal(rolledBack, true)
  assert.equal(persisted, false)
  assert.deepEqual(attemptedWrites, [])
})

test('opening the same local recovery version reuses the saved copy without touching the original', async t => {
  const values = new Map([['local', { data: original }]])
  globalThis.indexedDB = {
    open() {
      const request = { result: { transaction() {
        const transaction = { objectStore() {
          return {
            get(key) {
              const read = { result: values.get(key) }
              queueMicrotask(() => { read.onsuccess?.(); transaction.oncomplete?.() })
              return read
            },
            put(value, key) { values.set(key, value) },
          }
        } }
        return transaction
      } } }
      queueMicrotask(() => request.onsuccess())
      return request
    },
  }
  t.after(() => delete globalThis.indexedDB)
  const { openLocalRecoveryCopy, readBackupWorkspace } = await moduleFor('./src/storage.ts', {
    '@supabase/supabase-js': 'export const createClient = () => { throw new Error("Unexpected cloud access") }',
    './cloudConfiguration': 'export const isNativeAndroid = false, readCloudProject = () => null',
  })
  const alternative = { ...original, pages: original.pages.map(page => ({ ...page, title: 'Recovery fixture' })) }
  const first = await openLocalRecoveryCopy('fixture-key', { at: '2026-12-19T17:00:00Z', data: alternative }, AbortSignal.timeout(1000))
  const second = await openLocalRecoveryCopy('fixture-key', { at: '2026-12-19T17:00:00Z', data: alternative }, AbortSignal.timeout(1000))
  assert.equal(first.id, second.id)
  assert.equal(values.get(first.id).data.pages[0].title, 'Recovery fixture')
  assert.strictEqual(values.get('local').data, original)
  assert.equal(values.get('listva:restored-copies').length, 1)

  await t.test('cloud backup reads the current document after pending changes settle', async () => {
    let current = original
    const signal = AbortSignal.timeout(1000)
    const settled = async () => { current = alternative; return true }
    const result = await readBackupWorkspace('cloud-user', 'cloud-user', () => current, settled, signal)
    assert.strictEqual(result, alternative)
  })

  await t.test('backup reads the newest committed workspace, not a stale tab snapshot', async () => {
    const signal = AbortSignal.timeout(1000)
    const settled = async () => { values.set('local', { data: alternative }); return true }
    assert.strictEqual(await readBackupWorkspace('local', 'local', () => original, settled, signal), alternative)
    await assert.rejects(readBackupWorkspace('local', 'local', () => original, async () => false, signal), /сохранить текущие правки/)
  })
})

test('backup inspection rejects a cyclic page tree before writing a restored copy', async t => {
  const { exportBackup, inspectBackup, writes } = await fixture(t)
  const cyclic = { ...original, pages: [{ ...original.pages[0], parentId: 'child' }, original.pages[1]] }
  await assert.rejects(archiveOf(exportBackup, cyclic), /циклическ/)
  const { file } = await archiveOf(exportBackup)
  const entries = unzipSync(new Uint8Array(await file.arrayBuffer()))
  entries['workspace.json'] = strToU8(JSON.stringify(cyclic))
  const invalid = new File([zipSync(entries, { level: 0 })], 'cyclic.zip')
  await assert.rejects(inspectBackup(invalid, AbortSignal.timeout(1000)), /циклическ/)
  assert.equal(writes.length, 0)
})

test('backup inspection reports broken record templates before restoration', async t => {
  const { exportBackup, inspectBackup, writes } = await fixture(t)
  const { file } = await archiveOf(exportBackup)
  const entries = unzipSync(new Uint8Array(await file.arrayBuffer()))
  const document = { ...original, databases: [{ ...original.databases[0],
    templates: [{ id: 'template', name: 'Template', title: 'Title', icon: 'file', cells: null, blocks: [] }],
  }] }
  let aborted = false, chunks = 0
  const writer = new WritableStream({ write() { chunks++ }, abort() { aborted = true } }).getWriter()
  await assert.rejects(exportBackup(document, 'fixture-local', writer, () => {}, AbortSignal.timeout(1000)), /шаблон записи/)
  assert.equal(aborted, true)
  assert.equal(chunks, 0)
  entries['workspace.json'] = strToU8(JSON.stringify(document))
  const invalid = new File([zipSync(entries, { level: 0 })], 'broken-template.zip')
  await assert.rejects(inspectBackup(invalid, AbortSignal.timeout(1000)), /шаблон записи/)
  assert.equal(writes.length, 0)
})

test('backup refuses an invisible database row that is its own parent', async t => {
  const { exportBackup } = await fixture(t)
  const db = original.databases[0]
  const row = { ...db.rows[0], parentRowId: db.rows[0].id }
  await assert.rejects(archiveOf(exportBackup, { ...original, databases: [{ ...db, rows: [row] }] }), /циклическая вложенность записей/)
})

test('backup does not export records or fields with repeated identifiers', async t => {
  const { exportBackup } = await fixture(t)
  const db = original.databases[0]
  for (const suspect of [{ ...db, fields: [db.fields[0], db.fields[0]] },
    { ...db, rows: [db.rows[0], db.rows[0]] }]) {
    const broken = { ...original, databases: [suspect] }
    await assert.rejects(archiveOf(exportBackup, broken), /повторяющиеся идентификаторы/)
  }
})

test('backup does not save malformed database views that would crash when opened', async t => {
  const { exportBackup } = await fixture(t)
  const document = structuredClone(original)
  document.databases[0].views = [{ id: 'list', name: 'Задачи', hiddenFieldIds: {} }]
  await assert.rejects(archiveOf(exportBackup, document), /неизвестный формат/)
})

test('backup inspection rejects malformed cells but accepts a legacy blank', async t => {
  const { exportBackup, inspectBackup, writes } = await fixture(t)
  const document = structuredClone(original)
  document.databases[0].rows[0].cells.legacyBlank = null
  const { file } = await archiveOf(exportBackup, document)
  assert.equal((await inspectBackup(file, AbortSignal.timeout(2000))).document.databases[0].rows[0].cells.legacyBlank,null)
  const entries = unzipSync(new Uint8Array(await file.arrayBuffer()))
  document.databases[0].rows[0].cells.relation = ['child', 42]
  entries['workspace.json'] = strToU8(JSON.stringify(document))
  await assert.rejects(inspectBackup(new File([zipSync(entries,{ level: 0 })],'invalid-cells.zip'),AbortSignal.timeout(2000)),/неизвестный формат/)
  assert.equal(writes.length,0)
})
