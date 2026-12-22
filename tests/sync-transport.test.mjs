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
  let document = base, revision = 41, count = 0, lastMutation, savedRevision
  const requests = []
  globalThis.inlifeTestCloud = {
    rpc(name, payload) {
      assert.equal(name, 'save_inlife_workspace_v2')
      requests.push(structuredClone(payload))
      return { abortSignal: async () => {
        if (payload.expected_revision === revision) {
          revision++
          savedRevision = revision
          count++
          lastMutation = payload.mutation_id
          document = { ...document, mainRevision: payload.changes.mainRevision, pages: Object.values(payload.changes.pages.changed) }
          throw new Error('Synthetic loss after commit')
        }
        assert.equal(payload.mutation_id, lastMutation)
        return { data: savedRevision, error: null }
      } }
    },
  }
  globalThis.inlifeTestRead = async since => since === undefined || since < revision ? { revision, document } : null
  const { saveCloudSpace, readCloudSpace } = await import(pathToFileURL(join(dir, 'spaces.mjs')))
  const attempt = { id: '6e44d950-32e1-4e16-9fe1-57132534aa94', baseline: base }
  await assert.rejects(saveCloudSpace('main', edited, 12, 41, attempt), /after commit/)
  const another = { ...page, id: 'later', title: 'Edited by another client' }
  document = { ...document, mainRevision: 14, pages: [...document.pages, another] }
  revision++
  const confirmed = await saveCloudSpace('main', structuredClone(edited), 12, 41,
    { ...structuredClone(attempt), compareValues: true })
  assert.deepEqual(confirmed, { revision: 13, storageRevision: 42 })
  assert.deepEqual(requests[0], requests[1])
  assert.equal(count, 1)
  assert.deepEqual(await readCloudSpace('main', 13, 42), { revision: 14, storageRevision: 43,
    document: { ...edited, pages: [...edited.pages, another] } })
  assert.equal(await readCloudSpace('main', 14, 43), null)
})

test('retrying a created space with the same operation ID cannot overwrite the first saved copy', async () => {
  const calls = []
  const saved = new Map()
  globalThis.inlifeTestCloud = {
    from(table) {
      assert.equal(table, 'listva_spaces')
      return { upsert(payload, options) {
        assert.deepEqual(options, { onConflict: 'owner_id,id', ignoreDuplicates: true })
        calls.push(payload)
        return { select: () => ({ abortSignal: () => ({ maybeSingle: async () => {
          if (saved.has(payload.id)) return { data: null, error: null }
          saved.set(payload.id, payload.document)
          throw new Error('test response lost')
        } }) }) }
      } }
    },
  }
  const { createSpace } = await import(pathToFileURL(join(dir, 'spaces.mjs')).href + '?copy')
  const id = 'space-10000000-0000-4000-8000-000000000001'
  const first = { schema: 1, pages: [{ id: 'keep-this' }], databases: [] }
  await assert.rejects(createSpace(false, 'Copy', { ownerId: 'owner', workspace: first }, id), /response lost/)
  assert.deepEqual(await createSpace(false, 'Copy', { ownerId: 'owner', workspace: { schema: 1, pages: [], databases: [] } }, id),
    { id, name: 'Copy', created: false })
  assert.equal(saved.size, 1)
  assert.strictEqual(saved.get(id), first)
  assert.deepEqual(calls.map(call => call.id), [id, id])
});
