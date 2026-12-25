import assert from 'node:assert/strict'
import { test } from 'node:test'
import { shareAttachmentRead, leaseAttachmentRead, watchAttachmentPreview } from '../src/attachmentPreview.ts'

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

test('shared object URLs survive active consumers and release after the last closes', async () => {
  const cache = new Map(), revoked = []
  let reads = 0
  const load = async () => 'blob:' + ++reads
  const acquire = () => leaseAttachmentRead(cache, 'file', load, url=>revoked.push(url), 0)
  const first = acquire(), second = acquire()
  assert.strictEqual(first.promise, second.promise)
  assert.equal(await first.promise,'blob:1')
  first.release(); first.release()
  await new Promise(resolve=>setTimeout(resolve,5))
  assert.equal(cache.size,1); assert.deepEqual(revoked,[])
  second.release()
  const reopened = acquire()
  await new Promise(resolve=>setTimeout(resolve,5))
  assert.equal(await reopened.promise,'blob:1'); assert.equal(reads,1); assert.deepEqual(revoked,[])
  reopened.release()
  await new Promise(resolve=>setTimeout(resolve,5))
  assert.equal(cache.size,0); assert.deepEqual(revoked,['blob:1'])
  const next=acquire(); assert.equal(await next.promise,'blob:2'); next.release()
  await new Promise(resolve=>setTimeout(resolve,5))
  assert.deepEqual(revoked,['blob:1','blob:2'])
})

test('abandoned in-flight local reads release on completion, failed reads remain retryable', async () => {
  const cache=new Map(), revoked=[]
  let complete
  const lease=leaseAttachmentRead(cache,'late',()=>new Promise(resolve=>{complete=resolve}),url=>revoked.push(url),0)
  await tick(); lease.release(); await new Promise(resolve=>setTimeout(resolve,5))
  assert.equal(cache.size,0); complete('blob:late'); await lease.promise; assert.deepEqual(revoked,['blob:late'])
  const bad=leaseAttachmentRead(cache,'missing',async()=>{throw new Error('not ready')},url=>revoked.push(url),0)
  await assert.rejects(bad.promise,/not ready/); bad.release(); assert.equal(cache.size,0)
  const retry=leaseAttachmentRead(cache,'missing',async()=> 'blob:retry',url=>revoked.push(url),0)
  assert.equal(await retry.promise,'blob:retry'); retry.release(); await new Promise(resolve=>setTimeout(resolve,5))
  assert.equal(cache.size,0)
})

test('opening and closing 1000 distinct previews keeps no idle object URLs', async () => {
  const cache=new Map(), revoked=[]
  const leases=Array.from({length:1000},(_,i)=>leaseAttachmentRead(cache,String(i),async()=> 'blob:'+i,url=>revoked.push(url),0))
  await Promise.all(leases.map(lease=>lease.promise)); assert.equal(cache.size,1000)
  leases.forEach(lease=>lease.release()); await new Promise(resolve=>setTimeout(resolve,10))
  assert.equal(cache.size,0); assert.equal(new Set(revoked).size,1000)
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
