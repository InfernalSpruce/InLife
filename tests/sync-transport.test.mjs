import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { test } from 'node:test'
import { rolldown } from 'rolldown'

const dir = await mkdtemp(join(tmpdir(), 'inlife-sync-transport-'))
const bundle = await rolldown({
  input: './src/spaces.ts',
  plugins: [{
    name: 'fake-storage',
    resolveId: request => request === './storage' ? '\0fake-storage' : null,
    load: id => id === '\0fake-storage' ? `
      export const cloud = globalThis.inlifeTestCloud
      export const readCloud = (...args) => globalThis.inlifeTestRead(...args)
      export const readCloudHead = () => { throw new Error('Unexpected readCloudHead') }
      export const readLocal = () => { throw new Error('Unexpected IndexedDB read') }
      export const saveCloud = () => { throw new Error('Unexpected legacy write') }
      export const updateLocalSpaces = () => { throw new Error('Unexpected space update') }
    ` : null,
  }],
})
await bundle.write({ dir, format: 'esm', entryFileNames: 'spaces.mjs' })
await bundle.close()
test.after(() => rm(dir, { recursive: true, force: true }))

test('the v2 client retries with the original mutation ID after a simulated lost save response', async () => {
  const page = { id: 'notes', parentId: null, databaseIds: [], title: 'Before', blocks: [] }
  const base = { schema: 1, pages: [page], databases: [] }
  const edited = { ...base, pages: [{ ...page, title: 'After' }] }
  let document = base, revision = 41, count = 0, lastMutation
  const requests = []
  globalThis.inlifeTestCloud = {
    rpc(name, payload) {
      assert.equal(name, 'save_inlife_workspace_v2')
      requests.push(structuredClone(payload))
      return { abortSignal: async () => {
        if (payload.expected_revision === revision) {
          revision++
          count++
          lastMutation = payload.mutation_id
          document = { ...document, mainRevision: payload.changes.mainRevision, pages: Object.values(payload.changes.pages.changed) }
          throw new Error('Synthetic loss after commit')
        }
        assert.equal(payload.mutation_id, lastMutation)
        return { data: revision, error: null }
      } }
    },
  }
  globalThis.inlifeTestRead = async since => since === undefined || since < revision ? { revision, document } : null
  const { saveCloudSpace, readCloudSpace } = await import(pathToFileURL(join(dir, 'spaces.mjs')))
  const attempt = { id: '6e44d950-32e1-4e16-9fe1-57132534aa94', baseline: base }
  await assert.rejects(saveCloudSpace('main', edited, 12, 41, attempt), /after commit/)
  const confirmed = await saveCloudSpace('main', structuredClone(edited), 12, 41,
    { ...structuredClone(attempt), compareValues: true })
  assert.deepEqual(confirmed, { revision: 13, storageRevision: 42 })
  assert.deepEqual(requests[0], requests[1])
  assert.equal(count, 1)
  assert.deepEqual((await readCloudSpace('main', 12, 41)).document, edited)
  assert.equal(await readCloudSpace('main', 13, 42), null)
})
