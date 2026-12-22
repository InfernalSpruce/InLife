import assert from 'node:assert/strict'
import { test } from 'node:test'
import { rolldown } from 'rolldown'

import { readCompatibleShare } from '../src/shareCompatibility.ts'

test('public link settings fall back only when the new access columns are missing', async () => {
  for (const error of [
    { code: '42703', message: 'column inlife_page_shares.selected_children does not exist' },
    { code: 'PGRST204', message: "Could not find the 'password_protected' column of 'inlife_page_shares' in the schema cache" },
  ]) {
    const older = { data: { token: 'legacy', include_children: false }, error: null }
    const result = await readCompatibleShare(async () => ({ error }), async () => older)
    assert.deepEqual(result, { legacy: true, result: older })
  }
  for (const error of [null, { code: '42501', message: 'permission denied' },
    { code: '42703', message: 'column page_id does not exist' },
    { code: 'PGRST202', message: 'function not found' },
    { code: 'NETWORK', message: 'password_protected' }]) {
    const modern = { data: null, error }
    const result = await readCompatibleShare(async () => modern, () => assert.fail('Unexpected legacy fallback'))
    assert.deepEqual(result, { legacy: false, result: modern })
  }
})

test('legacy publications continue to refresh without new access columns', async t => {
  const mocks = {
    './storage': 'export const cloud = globalThis.legacyShareFixture',
    './sharedDocument': 'export const SHARE_VISIBILITY_VERSION = 6, defaultPresentation = {}; export const publishedDocument = (_data, id, children, _presentation, revision, selected) => ({ id, children, revision, selected })',
  }
  const bundle = await rolldown({ input: './src/sharedPublication.ts', plugins: [{
    name: 'legacy publication transport', resolveId: id => Object.hasOwn(mocks, id) ? '\0' + id : null,
    load: id => mocks[id.slice(1)] ?? null,
  }] })
  const { output } = await bundle.generate({ format: 'es' })
  await bundle.close()
  const reads = [], writes = []
  globalThis.legacyShareFixture = { from: () => ({
    select: columns => {
      reads.push(columns)
      const query = { eq: () => query, abortSignal: () => Promise.resolve(columns.includes('selected_children')
        ? { error: { code: '42703', message: 'column inlife_page_shares.selected_children does not exist' } }
        : { data: [{ token: 'old', page_id: 'page', include_children: false, revision: 1, sync_id: 'current' }], error: null }) }
      return query
    },
    update: ({ document }) => {
      const query = { eq: () => query, select: () => query, abortSignal: () => query,
        maybeSingle: async () => { writes.push(document); return { data: { token: 'old' }, error: null } } }
      return query
    },
  }) }
  t.after(() => delete globalThis.legacyShareFixture)
  const { refreshPublications } = await import('data:text/javascript;base64,' + Buffer.from(output[0].code).toString('base64'))
  await refreshPublications('fixture-space', { schema: 1, pages: [], databases: [] }, 2)
  assert.equal(reads.length, 2)
  assert.ok(reads[0].includes('selected_children'))
  assert.ok(!reads[1].includes('selected_children'))
  assert.deepEqual(writes, [{ id: 'page', children: false, revision: 2, selected: undefined }])
})
