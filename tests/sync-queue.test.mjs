import assert from 'node:assert/strict'
import { test } from 'node:test'
import { rolldown } from 'rolldown'
import { changeSyncQueue, readSyncQueue } from '../src/syncQueue.ts'
import { afterRejectedSyncWrite, backgroundPollMs, nextSyncAt } from '../src/syncSchedule.ts'

test('draft queue persists independently for each account and clears only completed spaces', () => {
  const values = new Map()
  const storage = { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value) }
  const first = 'space-12345678-0000-4000-8000-0123456789ab'
  const second = 'space-22345678-0000-4000-8000-0123456789ab'
  assert.equal(changeSyncQueue(storage, 'owner', first, true), true)
  assert.equal(changeSyncQueue(storage, 'owner', second, true), true)
  assert.equal(changeSyncQueue(storage, 'owner', first, true), false)
  assert.equal(changeSyncQueue(storage, 'other-owner', 'main', true), true)
  const reopened = { ...storage }
  assert.deepEqual(readSyncQueue(reopened, 'owner').filter(id => id !== second), [first])
  assert.equal(changeSyncQueue(reopened, 'owner', first, false), true)
  assert.deepEqual(readSyncQueue(storage, 'owner'), [second])
  assert.deepEqual(readSyncQueue(storage, 'other-owner'), ['main'])
})

test('a saved draft is discoverable after restart without a localStorage notification', async t => {
  const values = new Map()
  let failNextMarker = false
  globalThis.IDBKeyRange = { bound: (lo, hi) => ({ lo, hi }) }
  globalThis.indexedDB = { open: () => {
    const request = { result: { transaction(_store, mode) {
      const writes = [], reads = []
      const transaction = {
        abort() { this.aborted = true },
        objectStore: () => ({
          put(value, key) {
            if (failNextMarker && key.startsWith('pending-sync:')) {
              failNextMarker = false
              throw new Error('test disk failure')
            }
            writes.push(() => values.set(key, structuredClone(value)))
          },
          delete(key) { writes.push(() => values.delete(key)) },
          getAllKeys({ lo, hi }) {
            const query = { result: [] }
            reads.push(() => {
              query.result = [...values.keys()].filter(key => key >= lo && key <= hi)
              query.onsuccess()
            })
            return query
          },
        }),
      }
      queueMicrotask(() => {
        if (transaction.aborted) { transaction.onabort?.(); return }
        if (mode === 'readwrite') for (const apply of writes) apply()
        for (const read of reads) read()
        transaction.oncomplete?.()
      })
      return transaction
    } } }
    queueMicrotask(() => request.onsuccess?.())
    return request
  } }
  t.after(() => { delete globalThis.indexedDB; delete globalThis.IDBKeyRange })
  const bundle = await rolldown({
    input: './src/storage.ts',
    plugins: [{
      name: 'local cloud configuration',
      resolveId: request => request === './cloudConfiguration' ? '\0local-cloud' : null,
      load: id => id === '\0local-cloud' ? 'export const isNativeAndroid = false; export const readCloudProject = () => null;' : null,
    }],
  })
  const { output } = await bundle.generate({ format: 'es', intro: 'import.meta.env = {};', codeSplitting: false })
  await bundle.close()
  const storage = await import('data:text/javascript;base64,' + Buffer.from(output[0].code).toString('base64'))
  const writeWorkspaceSnapshot = storage.writeWorkspaceSnapshot ?? ((key, value) => storage.writeLocal('workspaces', key, value))
  const readPendingSyncSpaces = storage.readPendingSyncSpaces ?? (scope => readSyncQueue({ getItem: () => null }, scope))
  const first = 'space-12345678-0000-4000-8000-0123456789ab'
  const snapshot = { data: { schema: 1, pages: [], databases: [] }, dirty: true, revision: 3 }
  await writeWorkspaceSnapshot('owner:' + first, snapshot, { scope: 'owner', spaceId: first })
  await writeWorkspaceSnapshot('other', snapshot, { scope: 'other', spaceId: 'main' })
  assert.deepEqual(await readPendingSyncSpaces('owner'), [first])
  assert.deepEqual(await readPendingSyncSpaces('other'), ['main'])
  failNextMarker = true
  await assert.rejects(writeWorkspaceSnapshot('owner', snapshot, { scope: 'owner', spaceId: 'main' }), /disk failure/)
  assert.equal(values.has('owner'), false, 'a draft and its marker must commit together')
  assert.deepEqual(await readPendingSyncSpaces('owner'), [first])
  await writeWorkspaceSnapshot('owner:' + first, { ...snapshot, dirty: false }, { scope: 'owner', spaceId: first })
  assert.deepEqual(await readPendingSyncSpaces('owner'), [])
  assert.deepEqual(await readPendingSyncSpaces('other'), ['main'])
})

test('background checks continue, reconnect can flush dirty changes, and retries respect backoff', () => {
  assert.equal(nextSyncAt(1000, undefined, 0, 1000, 0, false, true), 1000 + backgroundPollMs)
  assert.equal(nextSyncAt(5000, 4800, 4950, 3500, 0, true, false, true), 5000)
  assert.equal(nextSyncAt(5000, 4800, 4950, 3500, 8000, false, true, true), 8000)
  assert.equal(nextSyncAt(5000, 4800, 4950, 3500, 0), 5750)
})

test('an exact readback at the next revision confirms a write that lost its response', () => {
  const block = value => ({ type: 'paragraph', content: value })
  const document = { schema: 1, pages: [{ id: 'one', title: 'Page', parentId: null, databaseIds: [], blocks: [block('Captured edit')] }], databases: [] }
  const attempt = { revision: 12, storageRevision: 41, data: document }
  const remote = { revision: 13, storageRevision: 43, document: structuredClone(document) }
  assert.equal(afterRejectedSyncWrite(attempt, remote, true), 'confirm')
  assert.equal(afterRejectedSyncWrite(attempt, { ...remote, revision: 14 }, true), 'merge')
  remote.document.pages[0].blocks[0].content = 'Different edit'
  assert.equal(afterRejectedSyncWrite(attempt, remote, true), 'merge')
  assert.equal(afterRejectedSyncWrite({ revision: null, data: document }, { revision: 1, document }, true), 'confirm')
})

test('a refused write does not immediately retry an unchanged or older cloud revision', () => {
  const attempted = { revision: 6, storageRevision: 42 }
  assert.equal(afterRejectedSyncWrite(attempted, { revision: 5, storageRevision: 44 }, true), 'retry')
  assert.equal(afterRejectedSyncWrite(attempted, { revision: 6, storageRevision: 42 }, true), 'retry')
  assert.equal(afterRejectedSyncWrite(attempted, { revision: 6, storageRevision: 43 }, true), 'refresh-storage')
  assert.equal(afterRejectedSyncWrite(attempted, { revision: 6 }, false), 'retry')
  assert.equal(afterRejectedSyncWrite(attempted, { revision: 7 }, false), 'merge')
  assert.equal(afterRejectedSyncWrite({ revision: null }, { revision: 1 }, true), 'merge')
})
