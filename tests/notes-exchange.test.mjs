import assert from 'node:assert/strict'
import { test } from 'node:test'
import { rolldown } from 'rolldown'
import { strToU8, zipSync } from 'fflate'

test('CSV archive restores packaged non-image files as attachments, not plain text', async t => {
  const mock = {
    '@blocknote/core': 'export const BlockNoteEditor = { create: () => { throw new Error("CSV should not open a Markdown editor") } }',
    './editorSchema': 'export const editorSchema = {}',
    './storage': 'export const uploadFile = (...args) => globalThis.notesUpload(...args)',
  }
  const b = await rolldown({
    input: './src/notesExchange.ts',
    plugins: [{
      name: 'local import fixtures',
      resolveId: request => Object.hasOwn(mock, request) ? '\0' + request : null,
      load: id => mock[id.slice(1)] ?? null,
    }],
  })
  const { output } = await b.generate({ format: 'es', codeSplitting: false })
  await b.close()
  const { appendImportedNotes, importNotes } = await import('data:text/javascript;base64,' + Buffer.from(output[0].code).toString('base64'))
  const files = []
  globalThis.notesUpload = async (scope, file) => {
    assert.equal(scope, 'fixture')
    files.push({ name: file.name, type: file.type, data: await file.text() })
    return 'listva-file:' + files.length
  }
  t.after(() => delete globalThis.notesUpload)
  const archive = zipSync({
    'Class.csv': strToU8('Название,Файлы,Ссылка\nУрок,"Вложения/1 — План.pdf\nВложения/2 — sample.txt\nВложения/3 — summary.csv",https://example.test/guide.pdf\n'),
    'Вложения/1 — План.pdf': strToU8('%PDF fixture'),
    'Вложения/2 — sample.txt': strToU8('extra note'),
    'Вложения/3 — summary.csv': strToU8('Title,Count\nLesson,10'),
  })
  const broken = zipSync({
    'Class.csv': strToU8('Название,Файлы\nУрок,Вложения/1 — План.pdf'),
    'Вложения/1 — План.pdf': strToU8('%PDF fixture'),
    'Broken.csv': strToU8('Название,Файлы\n"незакрытая кавычка'),
  })
  await assert.rejects(importNotes([new File([broken], 'Broken.zip')], 'fixture'), /Broken\.csv.*незакрытая кавычка/)
  assert.deepEqual(files, [], 'bad CSV discovered later in the ZIP must not leave uploaded files')
  const { model, missing } = await importNotes([new File([archive], 'Class.zip')], 'fixture')
  assert.equal(model.databases.length, 1, 'a packed CSV is not a second database')
  const database = model.databases[0]
  assert.deepEqual(database.fields.map(field => field.kind), ['files', 'text'])
  assert.deepEqual(database.rows[0].cells[database.fields[0].id].map(entry => JSON.parse(entry)), [
    { name: 'План.pdf', source: 'listva-file:1' }, { name: 'sample.txt', source: 'listva-file:2' }, { name: 'summary.csv', source: 'listva-file:3' },
  ])
  assert.equal(database.rows[0].cells[database.fields[1].id], 'https://example.test/guide.pdf')
  assert.deepEqual(files, [
    { name: 'План.pdf', type: 'application/pdf', data: '%PDF fixture' },
    { name: 'sample.txt', type: 'text/plain', data: 'extra note' },
    { name: 'summary.csv', type: 'text/csv', data: 'Title,Count\nLesson,10' },
  ])
  assert.equal(missing, 0)
  const merged = appendImportedNotes({ schema: 1, pages: [], databases: [] }, model)
  const changed = { ...merged, pages: merged.pages.map(page => ({ ...page, title: 'Renamed while repairing storage' })) }
  assert.strictEqual(appendImportedNotes(changed, model), changed, 'retrying the same prepared import preserves edits and IDs')
})

test('CSV accepts a blank first line and the Excel separator directive', async () => {
  const mock = {
    '@blocknote/core': 'export const BlockNoteEditor = { create: () => { throw new Error("CSV should not open a Markdown editor") } }',
    './editorSchema': 'export const editorSchema = {}',
    './storage': 'export const uploadFile = () => { throw new Error("Unexpected attachment") }',
  }
  const b = await rolldown({
    input: './src/notesExchange.ts',
    plugins: [{
      name: 'CSV fixtures',
      resolveId: request => Object.hasOwn(mock, request) ? '\0' + request : null,
      load: id => mock[id.slice(1)] ?? null,
    }],
  })
  const { output } = await b.generate({ format: 'es', codeSplitting: false })
  await b.close()
  const { parseCsv, importNotes } = await import('data:text/javascript;base64,' + Buffer.from(output[0].code).toString('base64'))
  const expected = [['Имя', 'Цена'], ['Чай', '12,5']]
  assert.deepEqual(parseCsv('\r\nИмя;Цена\r\nЧай;12,5\r\n'), expected)
  assert.deepEqual(parseCsv('\uFEFFsep=;\r\nИмя;Цена\r\nЧай;12,5\r\n'), expected)
  assert.deepEqual(parseCsv('Имя;Цена\n"Чай"  ;12,5\n'), expected)
  assert.throws(() => parseCsv('Имя;Цена\n"Чай"лишнее;12,5\n'), /после закрывающей кавычки/)
  const numberedTitle = await importNotes([new File(['Название,Сумма\nСтол,240'], '3 — План.csv')], 'fixture')
  assert.equal(numberedTitle.model.databases[0].name, '3 — План')
  const windows1251 = Uint8Array.from([0xc8,0xec,0xff,0x3b,0xd6,0xe5,0xed,0xe0,0x0d,0x0a,0xd7,0xe0,0xe9,0x3b,0x31,0x32,0x2c,0x35])
  const { model } = await importNotes([new File([windows1251], 'Old Excel.csv')], 'fixture')
  assert.equal(model.databases[0].titleFieldName, 'Имя')
  assert.equal(model.databases[0].fields[0].name, 'Цена')
  assert.equal(model.databases[0].rows[0].cells[model.databases[0].fields[0].id], 12.5)
})

test('two selected files named alike do not silently overwrite one another', async () => {
  const mock = {
    '@blocknote/core': 'export const BlockNoteEditor = { create: () => { throw new Error("CSV should not open a Markdown editor") } }',
    './editorSchema': 'export const editorSchema = {}',
    './storage': 'export const uploadFile = () => { throw new Error("Unexpected attachment") }',
  }
  const b = await rolldown({
    input: './src/notesExchange.ts',
    plugins: [{
      name: 'duplicate fixtures',
      resolveId: request => Object.hasOwn(mock, request) ? '\0' + request : null,
      load: id => mock[id.slice(1)] ?? null,
    }],
  })
  const { output } = await b.generate({ format: 'es', codeSplitting: false })
  await b.close()
  const { importNotes } = await import('data:text/javascript;base64,' + Buffer.from(output[0].code).toString('base64'))
  const first = new File(['Name,Class\nAda,A'], 'classes.csv')
  const second = new File(['Name,Class\nBob,B'], 'classes.csv')
  await assert.rejects(importNotes([first, second], 'fixture'), /разные файлы.*classes\.csv/)
  assert.equal((await importNotes([first, first], 'fixture')).model.databases.length, 1)
  const overlap = zipSync({ 'docs/../classes.csv': strToU8('Name,Class\nBob,B'),
    'classes.csv': strToU8('Name,Class\nAda,A') })
  await assert.rejects(importNotes([new File([overlap], 'Notes.zip')], 'fixture'), /дубликат пути.*classes\.csv/)
})

test('Markdown imports local links with fragments from normal text and table cells', async () => {
  const mock = {
    '@blocknote/core': `export const BlockNoteEditor = { create: () => ({ tryParseMarkdownToBlocks: value => value === 'table' ? [{
      type: 'table', content: { type: 'tableContent', rows: [{ cells: [{ type: 'tableCell', content: [globalThis.markdownLink] }] }] },
    }, { type: 'paragraph', content: [globalThis.markdownLink] }] : [{ type: 'paragraph', content: value }] }) }`,
    './editorSchema': 'export const editorSchema = {}',
    './storage': 'export const uploadFile = () => { throw new Error("Unexpected attachment") }',
  }
  const b = await rolldown({
    input: './src/notesExchange.ts',
    plugins: [{
      name: 'Markdown fixtures',
      resolveId: request => Object.hasOwn(mock, request) ? '\0' + request : null,
      load: id => mock[id.slice(1)] ?? null,
    }],
  })
  const { output } = await b.generate({ format: 'es', codeSplitting: false })
  await b.close()
  const { importNotes } = await import('data:text/javascript;base64,' + Buffer.from(output[0].code).toString('base64'))
  globalThis.markdownLink = { type: 'link', href: 'Lesson.md#section', content: [{ type: 'text', text: 'Open lesson', styles: { bold: true } }] }
  try {
    const source = zipSync({ 'Index.md': strToU8('table'), 'Lesson.md': strToU8('section'),
      'Course.MARKDOWN': strToU8('overview'), 'Course/Practice.md': strToU8('activity') })
    const { model } = await importNotes([new File([source], 'Notes.zip')], 'fixture')
    const index = model.pages.find(page => page.title === 'Index')
    const lesson = model.pages.find(page => page.title === 'Lesson')
    assert.equal(model.pages.find(page => page.title === 'Practice').parentId, model.pages.find(page => page.title === 'Course').id)
    for (const link of [index.blocks[0].content.rows[0].cells[0].content[0], index.blocks[1].content[0]]) {
      assert.equal(link.type, 'listvaPageLink')
      assert.equal(link.props.pageId, lesson.id)
      assert.equal(link.content[0].styles.bold, true)
    }
  } finally { delete globalThis.markdownLink }
})

test('Markdown ZIP recreates a packaged document link as a native file block', async t => {
  const mock = {
    '@blocknote/core': `export const BlockNoteEditor = { create: () => ({ tryParseMarkdownToBlocks: () => [
      { type: 'paragraph', content: [{ type: 'link', href: 'Вложения/1%20%E2%80%94%20Guide.md',
        content: [{ type: 'text', text: 'Учебное пособие', styles: {} }] }] },
    ] }) }`,
    './editorSchema': 'export const editorSchema = {}',
    './storage': 'export const uploadFile = (...args) => globalThis.notesUpload(...args)',
  }
  const b = await rolldown({
    input: './src/notesExchange.ts',
    plugins: [{
      name: 'Markdown file fixtures',
      resolveId: request => Object.hasOwn(mock, request) ? '\0' + request : null,
      load: id => mock[id.slice(1)] ?? null,
    }],
  })
  const { output } = await b.generate({ format: 'es', codeSplitting: false })
  await b.close()
  const { importNotes } = await import('data:text/javascript;base64,' + Buffer.from(output[0].code).toString('base64'))
  globalThis.notesUpload = async (scope, file) => {
    assert.equal(scope, 'fixture')
    assert.equal(file.name, 'Guide.md')
    assert.equal(file.type, 'text/markdown')
    assert.equal(await file.text(), 'Markdown fixture')
    return 'listva-file:packaged-guide'
  }
  t.after(() => delete globalThis.notesUpload)
  const archive = zipSync({ 'Guide.md': strToU8('document link'), 'Вложения/1 — Guide.md': strToU8('Markdown fixture') })
  const { model } = await importNotes([new File([archive], 'Guide.zip')], 'fixture')
  assert.equal(model.pages.length, 1, 'a packed Markdown file is not a second note')
  assert.deepEqual(model.pages[0].blocks, [{ type: 'file', props: { url: 'listva-file:packaged-guide', name: 'Учебное пособие' } }])
})

test('a Markdown title with inline links keeps its full text and original header formatting', async () => {
  const mock = {
    '@blocknote/core': `export const BlockNoteEditor = { create: () => ({ tryParseMarkdownToBlocks: markdown => markdown === 'formatted' ? [{
      type: 'heading', props: { level: 1 }, content: [
        { type: 'text', text: 'Read ', styles: {} },
        { type: 'link', href: 'Handout.md', content: [{ type: 'text', text: 'the handout', styles: { bold: true } }] },
      ],
    }] : [{ type: 'heading', props: { level: 1 }, content: [{ type: 'text', text: 'Handout', styles: {} }] }] }) }`,
    './editorSchema': 'export const editorSchema = {}',
    './storage': 'export const uploadFile = () => { throw new Error("Unexpected attachment") }',
  }
  const b = await rolldown({
    input: './src/notesExchange.ts',
    plugins: [{ name: 'styled Markdown title', resolveId: request => Object.hasOwn(mock, request) ? '\0' + request : null,
      load: id => mock[id.slice(1)] ?? null }],
  })
  const { output } = await b.generate({ format: 'es', codeSplitting: false })
  await b.close()
  const { importNotes } = await import('data:text/javascript;base64,' + Buffer.from(output[0].code).toString('base64'))
  const source = zipSync({ 'Lesson.md': strToU8('formatted'), 'Handout.md': strToU8('simple') })
  const { model } = await importNotes([new File([source], 'Notes.zip')], 'fixture')
  const [lesson, handout] = model.pages
  assert.equal(lesson.title, 'Read the handout')
  assert.equal(lesson.blocks[0].type, 'heading')
  assert.equal(lesson.blocks[0].content[1].props.pageId, handout.id)
  assert.equal(lesson.blocks[0].content[1].content[0].styles.bold, true)
  assert.equal(handout.blocks[0].type, 'paragraph', 'a plain duplicate heading is still omitted')
})

test('CSV preserves explicitly empty records while ignoring unstructured blank lines', async t => {
  const mock = {
    '@blocknote/core': 'export const BlockNoteEditor = { create: () => { throw new Error("Unexpected editor") } }',
    './editorSchema': 'export const editorSchema = {}',
    './storage': 'export const uploadFile = () => { throw new Error("Unexpected attachment") }',
  }
  const b = await rolldown({
    input: './src/notesExchange.ts',
    plugins: [{
      name: 'empty CSV fixtures',
      resolveId: request => Object.hasOwn(mock, request) ? '\0' + request : null,
      load: id => mock[id.slice(1)] ?? null,
    }],
  })
  const { output } = await b.generate({ format: 'es', codeSplitting: false })
  await b.close()
  const { parseCsv, importNotes } = await import('data:text/javascript;base64,' + Buffer.from(output[0].code).toString('base64'))
  assert.deepEqual(parseCsv('Title,Notes\n"", ""\n\n,\nOther,Text\n'), [['Title','Notes'], ['', ' ""'], ['', ''], ['Other','Text']])
  assert.deepEqual(parseCsv('Title\n""'), [['Title'], ['']])
  const content = Buffer.from('\uFEFFИмя\tЦена\r\n\t\r\nЧай\t12,5\r\n', 'utf16le')
  const { model } = await importNotes([new File([content], 'Excel.csv')], 'fixture')
  assert.equal(model.databases[0].rows.length, 2)
  assert.equal(model.databases[0].fields[0].name, 'Цена')
  assert.ok(model.pages.some(page => page.title === ''))

  await t.test('preserve leading zeroes and integers too large for exact numeric storage', async () => {
    const source = new File(['Title,Number,Amount,Price\nA,00042,9007199254740993,12.50'], 'Numbers.csv')
    const { model } = await importNotes([source], 'fixture')
    const db = model.databases[0]
    assert.deepEqual(db.fields.map(field => field.kind), ['text', 'text', 'number'])
    assert.deepEqual(db.fields.map(field => db.rows[0].cells[field.id]), ['00042', '9007199254740993', 12.5])
  })
})
