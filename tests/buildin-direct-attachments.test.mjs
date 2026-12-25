import assert from 'node:assert/strict'
import { test } from 'node:test'
import { buildinAttachmentName, directBuildinFileCount, directFileLimit, materializeDirectBuildinFiles,
  rememberDirectBuildinFiles, restoreDirectBuildinFiles } from '../src/buildinAttachments.ts'

test('private attachment uses the complete original filename, not the storage folder', () => {
  assert.equal(buildinAttachmentName('s3/private/%E8%B5%84%E6%96%99+%2B+2026.docx'), '\u8d44\u6599 + 2026.docx')
  assert.equal(buildinAttachmentName('s3/private/photo.jpg'), 'photo.jpg')
  assert.equal(buildinAttachmentName('s3/private/100%25.png'), '100%.png')
  assert.equal(buildinAttachmentName('s3/private/%2e%2e'), '')
  assert.equal(buildinAttachmentName('s3/private/%2Fsecret.txt'), '')
  assert.equal(buildinAttachmentName('s3/private/%00file'), '')
  assert.equal(buildinAttachmentName('https://example.test/a.pdf'), '')
})

const payload = { base64: Buffer.from('%PDF fixture').toString('base64'), mime: 'application/pdf' }
function fixture() {
  const block = { type: 'paragraph', id: 'one', content: [{ type: 'link',
    href: 'https://buildin.ai/docs/test', content: [{ type: 'text', text: 'План', styles: {} }] }] }
  const page = { id: 'demo', title: 'Private attachment', blocks: [block], databaseIds: [] }
  const archive = { format: 'listva-buildin-1', pages: [page], databases: [], attachments: [] }
  const asset = { block, pageId: page.id, blockId: 'native-file', key: 's3/draft-private-key.pdf',
    type: 'file', name: 'План.pdf', caption: 'План' }
  rememberDirectBuildinFiles(archive, [asset])
  return { archive, page, asset }
}

test('denied download stays a link, permission recovery installs the file without altering user text', async () => {
  const { archive, page, asset } = fixture()
  assert.equal(directBuildinFileCount(archive), 1)
  assert.ok(!JSON.stringify(archive).includes(asset.key))
  const save = async file => {
    assert.equal(file.name, 'План.pdf')
    assert.equal(file.type, 'application/pdf')
    assert.equal(await file.text(), '%PDF fixture')
    return 'listva-file:one'
  }
  const absent = await materializeDirectBuildinFiles(archive, 'local', save, () => {}, async () => undefined)
  assert.strictEqual(absent.archive, archive)
  assert.equal(absent.missed, 1)
  const ready = await materializeDirectBuildinFiles(archive, 'local', save, () => {}, async (...request) => {
    assert.deepEqual(request, ['native-file', asset.key])
    return payload
  })
  assert.equal(ready.missed, 0)
  assert.equal(ready.archive.pages[0].blocks[0].props.url, 'listva-file:one')
  assert.equal(restoreDirectBuildinFiles(ready.archive, page).blocks[0].type, 'file')
  const edited = { ...page, blocks: [{ ...page.blocks[0], content: 'Мой текст' }] }
  assert.strictEqual(restoreDirectBuildinFiles(ready.archive, edited), edited)
  const styled = { ...page, blocks: [{ ...page.blocks[0], props: { backgroundColor: 'blue' } }] }
  assert.strictEqual(restoreDirectBuildinFiles(ready.archive, styled), styled)
})

test('an oversized or malformed reply cannot become an uploaded file', async () => {
  const { archive } = fixture()
  for (const data of [{ base64: '!', mime: 'application/pdf' },
    { base64: 'A'.repeat(Math.ceil(directFileLimit / 3) * 4 + 4), mime: 'application/pdf' }, {}]) {
    const result = await materializeDirectBuildinFiles(archive, 'local',
      async () => assert.fail('upload should not happen'), () => {}, async () => data)
    assert.equal(result.missed, 1)
    assert.strictEqual(result.archive, archive)
  }
})

test('retry does not download and upload a successful file again, and cached references are scoped', async () => {
  const { archive } = fixture()
  let downloads = 0, uploads = 0
  const read = async () => { downloads++; return payload }
  const save = async () => 'listva-file:save-' + ++uploads
  for (const scope of ['local', 'local', 'other', 'other']) await materializeDirectBuildinFiles(archive, scope, save, () => {}, read)
  assert.equal(downloads, 2)
  assert.equal(uploads, 2)
})

test('expired authorization or a disk failure does not turn into a successful import', async () => {
  const { archive } = fixture()
  await assert.rejects(materializeDirectBuildinFiles(archive, 'local', async () => assert.fail('upload'), () => {},
    async () => { throw new Error('reauthenticate') }), /reauthenticate/)
  await assert.rejects(materializeDirectBuildinFiles(archive, 'local', async () => { throw new Error('disk full') }, () => {},
    async () => payload), /disk full/)
})

test('two authorized blocks referring to the same file use one saved attachment', async () => {
  const { archive, page, asset } = fixture()
  const second = { ...asset.block, id: 'second' }
  page.blocks.push(second)
  rememberDirectBuildinFiles(archive, [asset, { ...asset, block: second, blockId: 'native-second', name: 'Копия.pdf' }])
  let downloads = 0, uploads = 0
  const result = await materializeDirectBuildinFiles(archive, 'local', async () => 'listva-file:' + ++uploads, () => {},
    async () => { downloads++; return payload })
  assert.equal(downloads, 1)
  assert.equal(uploads, 1)
  assert.deepEqual(result.archive.pages[0].blocks.map(block => [block.props.url, block.props.name]),
    [['listva-file:1', 'План.pdf'], ['listva-file:1', 'Копия.pdf']])
})

test('parallel transfers stay bounded, preserve source order and retry a denied duplicate through its own location', async () => {
  const { archive, page, asset } = fixture()
  const other = Array.from({ length: 5 }, (_, i) => ({ ...asset.block, id: 'other-' + i }))
  page.blocks.push(...other)
  rememberDirectBuildinFiles(archive, [asset, ...other.map((block, i) => ({ ...asset, block,
    blockId: block.id, key: i === 0 ? asset.key : 's3/fixture-' + i, name: block.id }))])
  let active = 0, peak = 0, downloads = [], uploads = 0
  const progress = []
  const result = await materializeDirectBuildinFiles(archive, 'local', async file => {
    uploads++
    assert.equal(await file.text(), '%PDF fixture')
    return 'listva-file:' + file.name
  }, done => progress.push(done), async (id, key) => {
    downloads.push([id, key])
    peak = Math.max(peak, ++active)
    await new Promise(resolve => setTimeout(resolve, id === 'other-1' ? 1 : 8))
    active--
    return id === asset.blockId ? undefined : payload
  })
  assert.equal(peak, 3)
  assert.equal(uploads, 5)
  assert.equal(result.missed, 1)
  assert.deepEqual(downloads.filter(([, key]) => key === asset.key).map(([id]) => id), [asset.blockId, 'other-0'])
  assert.deepEqual(progress, [1, 2, 3, 4, 5, 6])
  assert.strictEqual(result.archive.pages[0].blocks[0], asset.block)
  assert.deepEqual(result.archive.pages[0].blocks.slice(1).map(block => block.props.url), other.map(block => 'listva-file:' + block.id))
})

test('a failed transfer waits for in-flight saves and reuses them on retry without duplicate uploads', async () => {
  const { archive, page, asset } = fixture()
  const second = { ...asset.block, id: 'second' }
  page.blocks.push(second)
  rememberDirectBuildinFiles(archive, [asset, { ...asset, block: second, blockId: second.id, key: 's3/second', name: 'second' }])
  let fail = true, uploads = 0
  const read = async id => {
    if (fail && id === asset.blockId) throw new Error('expired authorization')
    return payload
  }
  const save = async file => {
    await new Promise(resolve => setTimeout(resolve, 10))
    uploads++
    return 'listva-file:' + file.name
  }
  await assert.rejects(materializeDirectBuildinFiles(archive, 'local', save, () => {}, read), /expired authorization/)
  assert.equal(uploads, 1, 'already started save has finished before retry')
  fail = false
  const ready = await materializeDirectBuildinFiles(archive, 'local', save, () => {}, read)
  assert.equal(ready.missed, 0)
  assert.equal(uploads, 2)
  assert.equal(ready.archive.pages[0].blocks[1].props.url, 'listva-file:second')
})

test('the byte limit is enforced after Base64 decoding even if padding hides one extra byte', async () => {
  const { archive } = fixture()
  const base64 = Buffer.alloc(directFileLimit + 1, 42).toString('base64')
  assert.equal(base64.length, Math.ceil(directFileLimit / 3) * 4)
  let uploaded = false
  const result = await materializeDirectBuildinFiles(archive, 'local', async () => {
    uploaded = true
    return 'listva-file:unexpected'
  }, () => {}, async () => ({ base64, mime: 'application/octet-stream' }))
  assert.equal(uploaded, false)
  assert.equal(result.missed, 1)
  assert.strictEqual(result.archive, archive)
})

test('an idle attachment slot starts the next file before its slow neighbour finishes', async () => {
  const { archive, page, asset } = fixture()
  const other = Array.from({ length: 3 }, (_, i) => ({ ...asset.block, id: 'later-' + i }))
  page.blocks.push(...other)
  rememberDirectBuildinFiles(archive, [asset, ...other.map(block => ({ ...asset, block, blockId: block.id,
    key: 's3/' + block.id, name: block.id }))])
  let releaseSlow
  const slow = new Promise(resolve => { releaseSlow = resolve })
  let startNext
  const next = new Promise(resolve => { startNext = resolve })
  let active = 0, peak = 0
  const importResult = materializeDirectBuildinFiles(archive, 'local', async file => 'listva-file:' + file.name,
    () => {}, async (id) => {
      peak = Math.max(peak, ++active)
      if (id === asset.blockId) await slow
      if (id === 'later-2') startNext(true)
      active--
      return payload
    })
  try {
    assert.equal(await Promise.race([next, new Promise(resolve => setTimeout(() => resolve(false), 80))]), true,
      'freed slot must not wait for the full initial batch')
  } finally { releaseSlow(); await importResult }
  assert.ok(peak <= 3)
  assert.equal((await importResult).missed, 0)
})
