import assert from 'node:assert/strict'
import { test } from 'node:test'
import { applyDurablePageHistory, recordAfterWorkspaceWrite } from '../src/workspaceHistoryRestore.ts'

const page = { id: 'one', title: 'Current', blocks: [], databaseIds: [] }
const initial = { schema: 1, pages: [page], databases: [] }
const restore = state => ({ ...state, pages: state.pages.map(note => ({ ...note, title: 'Earlier' })) })

test('a concurrent edit while waiting for history cannot leave a phantom restore entry', async () => {
  let live = initial
  const result = await applyDurablePageHistory(page, restore, {
    read: () => live,
    waitForHistory: async () => { live = { ...live, pages: [{ ...page, title: 'Another device' }] } },
    save: async () => assert.fail('obsolete restore must not save'),
    queueHistory: async () => assert.fail('obsolete restore must not be queued'),
    record: async () => assert.fail('obsolete restore must not add history'),
  })
  assert.equal(result, 'obsolete')
  assert.equal(live.pages[0].title, 'Another device')
})

test('a disk failure does not add the unapplied restore to page history', async () => {
  let pending
  const result = await applyDurablePageHistory(page, restore, {
    read: () => initial,
    waitForHistory: async () => {},
    save: async () => false,
    queueHistory: perform => (pending = perform()),
    record: async () => assert.fail('history must wait for durable workspace'),
  })
  assert.equal(result, 'unsaved')
  await pending
})

test('a successful restore reserves its place before the next edit records history', async () => {
  let durable
  let queue = Promise.resolve()
  const timeline = []
  const actions = {
    read: () => initial,
    waitForHistory: () => queue,
    save: () => new Promise(resolve => { durable = resolve }),
    queueHistory: task => (queue = queue.then(task)),
    record: async (before, after) => timeline.push([before.title, after.title]),
  }
  const restoring = applyDurablePageHistory(page, restore, actions)
  await Promise.resolve()
  const nextEdit = actions.queueHistory(async () => timeline.push(['Earlier', 'Typed after restore']))
  assert.deepEqual(timeline, [])
  durable(true)
  assert.equal(await restoring, 'changed')
  await nextEdit
  assert.deepEqual(timeline, [['Current', 'Earlier'], ['Earlier', 'Typed after restore']])
})

test('a concurrent edit to another page survives restoration of the selected page', async () => {
  const other = { ...page, id: 'another', title: 'Edited remotely' }
  let live = initial
  let committed
  const result = await applyDurablePageHistory(page,
    state => ({ ...state, pages: state.pages.map(item => item === page ? { ...page, title: 'Earlier' } : item) }),
    {
      read: () => live,
      waitForHistory: async () => { live = { ...live, pages: [page, other] } },
      save: async next => { committed = next; return true },
      queueHistory: task => task(),
      record: async () => {},
    })
  assert.equal(result, 'changed')
  assert.equal(committed.pages[0].title, 'Earlier')
  assert.strictEqual(committed.pages[1], other)
})

test('ordinary edits record a version only after storage confirms the workspace write', async () => {
  let complete
  const saved = new Promise(resolve => { complete = resolve })
  const history = []
  const pending = recordAfterWorkspaceWrite(saved, async () => { history.push('last confirmed edit') })
  await Promise.resolve()
  assert.deepEqual(history,[])
  complete(true)
  await pending
  assert.deepEqual(history,['last confirmed edit'])
  await recordAfterWorkspaceWrite(Promise.resolve(false), async () => assert.fail('an unsaved edit must not appear in history'))
})
