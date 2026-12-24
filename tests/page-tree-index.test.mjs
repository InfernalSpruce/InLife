import assert from 'node:assert/strict'
import { test } from 'node:test'
import { indexPageChildren } from '../src/pageHierarchy.ts'

test('sidebar groups parents once while retaining page order and roots', () => {
  let reads = 0
  const pages = Array.from({length: 5000}, (_, i) => ({
    id: 'p' + i,
    get parentId() { reads++; return i < 10 ? null : 'p' + (i % 10) },
  }))
  const groups = indexPageChildren(pages)
  assert.deepEqual(groups.get(null).map(p=>p.id),pages.slice(0,10).map(p=>p.id))
  for (let i=0;i<10;i++) assert.equal(groups.get('p'+i).length,499)
  assert.equal(groups.has('p100'),false)
  assert.ok(reads <= pages.length * 2)
})
