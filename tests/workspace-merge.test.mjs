import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { mergeWorkspace } from '../src/workspaceMerge.ts'

const block = (id, text) => ({ id, type: 'paragraph', content: text })
const page = (id, blocks = []) => ({ id, title: id, blocks, parentId: null, databaseIds: [] })
const workspace = (...pages) => ({ schema: 1, pages, databases: [] })

test('adds offline pages and blocks while retaining independent cloud edits', () => {
  const original = workspace(page('home', [block('intro', 'Original')]))
  const offline = workspace(page('home', [block('intro', 'Original'), block('offline', 'New block')]), page('new', [block('body', 'New page')]))
  const cloud = workspace(page('home', [block('intro', 'Cloud edit')]))
  assert.deepEqual(mergeWorkspace(structuredClone(original), offline, cloud), {
    document: workspace(page('home', [block('intro', 'Cloud edit'), block('offline', 'New block')]), offline.pages[1]),
    conflict: false,
  })
})

test('flags competing edits and respects an independent deletion', () => {
  const original = workspace(page('home', [block('intro', 'Original'), block('old', 'Remove')]))
  const offline = workspace(page('home', [block('intro', 'Offline edit')]))
  const cloud = workspace(page('home', [block('intro', 'Cloud edit'), block('old', 'Remove')]))
  assert.deepEqual(mergeWorkspace(original, offline, cloud), {
    document: workspace(page('home', [block('intro', 'Cloud edit')])), conflict: true,
  })
})

test('recovers a new top-level page from a cache without a saved base', () => {
  const draft = page('new', [block('body', 'Offline text')])
  assert.deepEqual(mergeWorkspace(undefined, workspace(draft), workspace(page('cloud'))), {
    document: workspace(page('cloud'), draft), conflict: true,
  })
})
