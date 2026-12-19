import assert from 'node:assert/strict'
import { test } from 'node:test'
import { rolldown } from 'rolldown'

test('one failed public page does not block subsequent batches, but refresh still reports failure', async t => {
  const mock = {
    './storage': 'export const cloud = globalThis.publicationFixture',
    './sharedDocument': 'export const SHARE_VISIBILITY_VERSION = 4, defaultPresentation = {}; export const publishedDocument = (_data, id, _children, _presentation, revision) => ({ id, revision })',
  }
  const bundle = await rolldown({
    input: './src/sharedPublication.ts',
    plugins: [{
      name: 'isolated publication transport',
      resolveId: id => Object.hasOwn(mock, id) ? '\0' + id : null,
      load: id => mock[id.slice(1)] ?? null,
    }],
  })
  const { output } = await bundle.generate({ format: 'es' })
  await bundle.close()
  const file = (token, revision, visibility_version = 4) => ({
    token, page_id: token, revision, visibility_version, include_children: false, sync_id: 'current',
  })
  const shares = [file('failed', 1), file('first-batch', 1), file('second-batch', 1), file('fresh', 2), file('newer', 3)]
  const writes = []
  const failure = new Error('one share failed')
  const listing = {
    eq: () => listing,
    abortSignal: () => Promise.resolve({ data: shares }),
  }
  globalThis.publicationFixture = {
    from: table => {
      assert.equal(table, 'inlife_page_shares')
      return {
        select: () => listing,
        update: ({ document }) => {
          const query = {
            eq: (field, value) => {
              if (field === 'token') assert.equal(document.id, value)
              if (field === 'document->>syncId') assert.equal(value, 'current')
              return query
            },
            select: () => query,
            abortSignal: () => query,
            maybeSingle: async () => {
              writes.push(document)
              return document.id === 'failed' ? { error: failure } : { data: { token: document.id } }
            },
          }
          return query
        },
      }
    },
  }
  t.after(() => delete globalThis.publicationFixture)
  const { refreshPublications } = await import('data:text/javascript;base64,' + Buffer.from(output[0].code).toString('base64'))
  await assert.rejects(refreshPublications('fixture-space', { schema: 1, pages: [], databases: [] }, 2), failure)
  assert.deepEqual(writes, [{ id: 'failed', revision: 2 }, { id: 'first-batch', revision: 2 }, { id: 'second-batch', revision: 2 }])
})

test('public database export omits reference-only links to private Buildin records', async () => {
  const virtual = '\0bookmark-fixture'
  const bundle = await rolldown({
    input: './src/sharedDocument.ts',
    plugins: [{
      name: 'ignore unrelated bookmark UI',
      resolveId: request => request === './WebBookmark' ? virtual : null,
      load: id => id === virtual ? 'export const bookmarkUrl = () => undefined, previewImage = () => undefined' : null,
    }],
  })
  const { output } = await bundle.generate({ format: 'es', codeSplitting: false })
  await bundle.close()
  const { publishedDocument, defaultPresentation } = await import('data:text/javascript;base64,' + Buffer.from(output[0].code).toString('base64'))
  const files = [JSON.stringify({ name: 'Reference', source: 'https://buildin.ai/docs/private-source', referenceOnly: true }),
    JSON.stringify({ name: 'Public', source: 'https://example.test/public.pdf' })]
  const text = text => ({ type: 'text', text, styles: { bold: true } })
  const cell = (href, label) => ({ type: 'tableCell', content: [{ type: 'link', href, content: [text(label)] }] })
  const table = { type: 'table', content: { type: 'tableContent', rows: [{ cells: [
    cell('https://buildin.ai/docs/00000000-0000-4000-8000-000000000001', 'Original record'),
    cell('https://example.test/attachment?token=fixture', 'Protected'),
    cell('https://buildin.ai/share/public-example', 'Public'),
  ] }] } }
  const root = { id: 'root', title: 'Root', parentId: null, databaseIds: ['db'], blocks: [table] }
  const child = { ...root, id: 'record', title: 'Record', parentId: 'root', databaseIds: [] }
  const workspace = { schema: 1, pages: [root, child], databases: [{ id: 'db', name: 'Files',
    fields: [{ id: 'files', kind: 'files', name: 'Files' }],
    rows: [{ id: 'row', pageId: child.id, cells: { files } }],
  }] }
  const result = publishedDocument(workspace, root.id, true, defaultPresentation, 1)
  assert.deepEqual(result.databases[0].rows[0].cells.files, [files[1]])
  assert.ok(!JSON.stringify(result).includes('private-source'))
  assert.ok(!JSON.stringify(result).includes('token=fixture'))
  assert.ok(!JSON.stringify(result).includes('/docs/00000000'))
  const publicLink = result.pages[0].blocks[0].content.rows[0].cells[2].content[0]
  assert.equal(publicLink.href, 'https://buildin.ai/share/public-example')
  assert.equal(publicLink.content[0].styles.bold, true)
})
