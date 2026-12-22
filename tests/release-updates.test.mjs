import assert from 'node:assert/strict'
import { test } from 'node:test'
import { rolldown } from 'rolldown'

const bundle = await rolldown({ input: './src/releaseUpdates.ts' })
const { output } = await bundle.generate({ format: 'es' })
await bundle.close()
const { fetchNewRelease } = await import('data:text/javascript;base64,' + Buffer.from(output[0].code).toString('base64'))

test('Windows only offers a newer release after its installer asset is uploaded', async t => {
  const request = globalThis.fetch
  t.after(() => { globalThis.fetch = request; delete globalThis.location })
  globalThis.location = { hostname: 'inlife.example' }
  const asset = { name: 'InLife-Windows-x64.zip', state: 'starter' }
  const release = { tag_name: 'v98.0.0', assets: [asset] }
  globalThis.fetch = async () => ({ ok: true, json: async () => release })
  const fetch = () => fetchNewRelease(AbortSignal.timeout(1000))
  assert.equal(await fetch(), null)
  asset.state = 'uploaded'
  assert.equal((await fetch()).windows, true)
  assert.match((await fetch()).downloadUrl, /InLife-Windows-x64\.zip$/)
  release.assets = []
  assert.equal(await fetch(), null, 'the Windows package may be attached later')
  globalThis.location = { hostname: 'notes.example' }
  assert.match((await fetch()).downloadUrl, /archive\/refs\/tags\/v98\.0\.0\.zip$/)
})
