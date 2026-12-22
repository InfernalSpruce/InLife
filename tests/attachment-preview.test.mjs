import assert from 'node:assert/strict'
import { test } from 'node:test'
import { shareAttachmentRead, watchAttachmentPreview } from '../src/attachmentPreview.ts'

const tick = () => new Promise(resolve => setImmediate(resolve))
const ready = url => ({ status: 'ready', url })

test('cloud preview retries a failed request when the connection returns', async () => {
  const events = new EventTarget()
  const states = []
  let connected = false, calls = 0
  const control = watchAttachmentPreview(events, async () => {
    calls++
    if (!connected) throw new Error('test network down')
    return 'https://storage.example/file-new'
  }, state => states.push(state), true, () => connected)
  await tick()
  assert.equal(states.at(-1).status, 'error')
  connected = true
  events.dispatchEvent(new Event('online'))
  await tick()
  assert.deepEqual(states.at(-1), ready('https://storage.example/file-new'))
  assert.equal(calls, 2)
  control.close()
})

test('an image load failure renews the cloud link once and then waits for a new connection', async () => {
  const events = new EventTarget(), states = []
  let calls = 0
  const control = watchAttachmentPreview(events, async () => 'https://storage.example/file-' + ++calls,
    state => states.push(state), true, () => true)
  await tick()
  control.failed('https://storage.example/file-1')
  await tick()
  assert.deepEqual(states.at(-1), ready('https://storage.example/file-2'))
  control.failed('https://storage.example/file-1')
  control.failed('https://storage.example/file-2')
  await tick()
  assert.equal(states.at(-1).status, 'error')
  assert.equal(calls, 2)
  events.dispatchEvent(new Event('online'))
  await tick()
  assert.deepEqual(states.at(-1), ready('https://storage.example/file-3'))
  control.close()
})

test('late failures cannot replace a fresh cloud URL and unmounted previews stop listening', async () => {
  const events = new EventTarget(), states = [], requests = []
  const controller = watchAttachmentPreview(events, () => new Promise((resolve, reject) => requests.push({ resolve, reject })),
    state => states.push(state), true, () => true)
  await tick()
  events.dispatchEvent(new Event('online'))
  await tick()
  requests[1].resolve('https://storage.example/current')
  requests[0].reject(new Error('late old error'))
  await tick()
  assert.deepEqual(states.at(-1), ready('https://storage.example/current'))
  controller.close()
  events.dispatchEvent(new Event('online'))
  controller.failed('https://storage.example/current')
  await tick()
  assert.equal(requests.length, 2)
})

test('permanently missing local media is not fetched repeatedly', async () => {
  const events = new EventTarget(), states = []
  let calls = 0
  const controller = watchAttachmentPreview(events, async () => { calls++; throw new Error('no local file') },
    state => states.push(state), false, () => true)
  await tick()
  events.dispatchEvent(new Event('online'))
  await tick()
  assert.equal(calls, 1)
  assert.equal(states.at(-1).status, 'error')
  controller.close()
})

test('a playback error after losing connection waits for online before renewing its link', async () => {
  const events = new EventTarget(), states = []
  let connected = true, calls = 0
  const control = watchAttachmentPreview(events, async () => 'https://storage.example/clip-' + ++calls,
    state => states.push(state), true, () => connected)
  await tick()
  connected = false
  control.failed('https://storage.example/clip-1')
  await tick()
  assert.equal(calls, 1)
  assert.equal(states.at(-1).status, 'error')
  connected = true
  events.dispatchEvent(new Event('online'))
  await tick()
  assert.deepEqual(states.at(-1), ready('https://storage.example/clip-2'))
  control.close()
})

test('simultaneous displays reuse one local read and object URL, but failures remain retryable', async () => {
  const cache = new Map()
  let reads = 0
  const load = async () => { reads++; return 'blob:one' }
  const first = shareAttachmentRead(cache,'file',load,true)
  const second = shareAttachmentRead(cache,'file',load,true)
  assert.strictEqual(first,second)
  assert.equal(await first,'blob:one')
  assert.equal(await shareAttachmentRead(cache,'file',load,true),'blob:one')
  assert.equal(reads,1)
  await assert.rejects(shareAttachmentRead(cache,'missing',async()=>{throw new Error('not ready')},true),/not ready/)
  assert.equal(await shareAttachmentRead(cache,'missing',async()=> 'blob:later',true),'blob:later')
})
test('concurrent cloud previews share signed-URL requests without reusing an expired response', async () => {
  const pending = new Map()
  let calls = 0
  const load = async () => 'https://storage.example/file-' + ++calls
  const first = shareAttachmentRead(pending,'space/file',load)
  const second = shareAttachmentRead(pending,'space/file',load)
  assert.strictEqual(first,second)
  assert.equal(await first,'https://storage.example/file-1')
  assert.equal(await shareAttachmentRead(pending,'space/file',load),'https://storage.example/file-2')
})
