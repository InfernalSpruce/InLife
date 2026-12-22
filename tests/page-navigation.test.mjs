import assert from 'node:assert/strict'
import { test } from 'node:test'
import { pageHistoryOffset } from '../src/pageNavigation.ts'

const base = 'https://test.invalid/app'
const entries = (...urls) => urls.map(url => ({ url: url === null ? null : base + url }))

test('page arrows follow history both ways and skip tab-induced duplicate URLs', () => {
  const pages = entries('', '#A', '#A', '#B')
  assert.equal(pageHistoryOffset(pages, 0, -1), 0)
  assert.equal(pageHistoryOffset(pages, 2, -1), -2)
  assert.equal(pageHistoryOffset(pages, 1, 1), 2)
  assert.equal(pageHistoryOffset(pages, 3, 1), 0)
})

test('page arrows stay in the current workspace and after branching cannot go forward', () => {
  const pages = entries(null, '?space=old#A', '?space=new#B', '?space=new#C')
  assert.equal(pageHistoryOffset(pages, 2, -1), 0)
  assert.equal(pageHistoryOffset(pages, 1, 1), 0)
  assert.equal(pageHistoryOffset(pages, 2, 1), 1)
  const branch = [...pages.slice(0, 3), ...entries('?space=new#D')]
  assert.equal(pageHistoryOffset(branch, 3, -1), -1)
  assert.equal(pageHistoryOffset(branch, 3, 1), 0)
})
