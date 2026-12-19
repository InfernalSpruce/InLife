import assert from 'node:assert/strict'
import { test } from 'node:test'
import { rolldown } from 'rolldown'

test('search finds the live rollup in record fields instead of its outdated Buildin snapshot', async () => {
  const bundle = await rolldown({ input: './src/workspaceSearch.ts' })
  const { output } = await bundle.generate({ format: 'es' })
  await bundle.close()
  const { searchWorkspace } = await import('data:text/javascript;base64,' + Buffer.from(output[0].code).toString('base64'))
  const pages = [{ id: 'report', title: 'Отчёт', parentId: null, databaseIds: [], blocks: [], createdAt: '2026-04-09T12:30:00' },
    { id: 'expense', title: 'Покупка', parentId: null, databaseIds: [], blocks: [] }]
  const expenses = { id: 'expenses', name: 'Покупки', fields: [{ id: 'amount', name: 'Сумма', kind: 'number' }],
    rows: [{ id: 'expense-row', pageId: 'expense', cells: { amount: 48123 } }] }
  const reports = { id: 'reports', name: 'Отчёты', fields: [
    { id: 'rel', name: 'Покупки', kind: 'relation', targetDatabaseId: 'expenses' },
    { id: 'created', name: 'Создано', kind: 'created-at', dateFormat: 'iso', showTime: false },
    { id: 'total', name: 'Итог закупок', kind: 'rollup', relationId: 'rel', rollupFieldId: 'amount', rollupOperation: 'sum', importedRollup: true },
  ], rows: [{ id: 'report-row', pageId: 'report', cells: { rel: ['expense'], total: 99777 } }] }
  assert.deepEqual(searchWorkspace(pages, [reports, expenses], '48123', 'records').map(hit => hit.page.id), ['report', 'expense'])
  assert.deepEqual(searchWorkspace(pages, [reports, expenses], '99777', 'records'), [])
  assert.deepEqual(searchWorkspace(pages, [reports, expenses], '48123', 'titles'), [])
  assert.deepEqual(searchWorkspace(pages, [reports, expenses], '2026-04-09', 'records').map(hit => hit.page.id), ['report'])
})

test('search highlights original Unicode text at the correct offset', async () => {
  const bundle = await rolldown({ input: './src/workspaceSearch.ts' })
  const { output } = await bundle.generate({ format: 'es' })
  await bundle.close()
  const { searchWorkspace } = await import('data:text/javascript;base64,' + Buffer.from(output[0].code).toString('base64'))
  const page = { id: 'notes', title: 'План', parentId: null, databaseIds: [],
    blocks: [{ type: 'paragraph', content: 'İ новый урок после перерыва' }] }
  const [hit] = searchWorkspace([page], [], 'урок')
  assert.equal(hit.snippet.match, 'урок')
  assert.equal(hit.snippet.before, 'İ новый ')
})

test('search matches composed queries against imported Unicode and highlights the original spelling', async () => {
  const bundle = await rolldown({ input: './src/workspaceSearch.ts' })
  const { output } = await bundle.generate({ format: 'es' })
  await bundle.close()
  const { searchWorkspace } = await import('data:text/javascript;base64,' + Buffer.from(output[0].code).toString('base64'))
  const original = 'новыи\u0306'
  const note = { id: 'notes', title: 'Отче\u0308т', parentId: null, databaseIds: [],
    blocks: [{ type: 'paragraph', content: 'İ проверка: ' + original + ' урок' }] }
  assert.equal(searchWorkspace([note], [], 'отчет', 'titles')[0].page.id, note.id)
  const [hit] = searchWorkspace([note], [], 'новый')
  assert.deepEqual(hit.snippet, { before: 'İ проверка: ', match: original, after: ' урок' })
})

test('search context does not split an emoji at the snippet boundary', async () => {
  const bundle = await rolldown({ input: './src/workspaceSearch.ts' })
  const { output } = await bundle.generate({ format: 'es' })
  await bundle.close()
  const { searchWorkspace } = await import('data:text/javascript;base64,' + Buffer.from(output[0].code).toString('base64'))
  const page = { id: 'notes', title: 'План', parentId: null, databaseIds: [],
    blocks: [{ type: 'paragraph', content: 'До 🚀' + 'a'.repeat(29) + 'слово' + 'b'.repeat(54) + '🐝конец' }] }
  const [hit] = searchWorkspace([page], [], 'слово')
  assert.ok(hit.snippet.before.startsWith('…🚀'))
  assert.ok(hit.snippet.after.endsWith('🐝…'))
})

test('title-only search keeps the database breadcrumb without reading record properties', async () => {
  const bundle = await rolldown({ input: './src/workspaceSearch.ts' })
  const { output } = await bundle.generate({ format: 'es' })
  await bundle.close()
  const { searchWorkspace } = await import('data:text/javascript;base64,' + Buffer.from(output[0].code).toString('base64'))
  const page = { id: 'notes', title: 'Урок', parentId: null, databaseIds: [], blocks: [] }
  let reads = 0
  const row = { id: 'row', pageId: page.id, get cells() { reads++; return { topic: 'Дизайн' } } }
  const database = { id: 'db', name: 'Занятия', fields: [{ id: 'topic', kind: 'text', name: 'Тема' }], rows: [row] }
  const pages = [page], databases = [database]
  assert.deepEqual(searchWorkspace(pages, databases, 'Урок', 'titles')[0].databases, ['Занятия'])
  assert.equal(reads, 0)
  assert.equal(searchWorkspace(pages, databases, 'Дизайн', 'records').length, 1)
  assert.ok(reads > 0)
})
