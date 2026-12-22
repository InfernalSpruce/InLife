import assert from 'node:assert/strict'
import { test } from 'node:test'
import { amendMindMapText, mindMapText } from '../src/mindMapText.ts'

const text = (value, styles = {}) => ({ type: 'text', text: value, styles })
test('editing a Buildin mind map label preserves untouched styles, links and emoji', () => {
  const emoji = { type: 'listvaInlineEmoji', props: { emoji: '🧠' } }
  const link = { type: 'link', href: 'https://example.test', content: [text('Ссылка', { italic: true })] }
  const original = [emoji, text('Привет', { bold: true }), text(' '), link]
  const edited = amendMindMapText(original, '🧠Приём Ссылочка')
  assert.equal(mindMapText(edited), '🧠Приём Ссылочка')
  const singleEdit = amendMindMapText(original, '🧠Привет Ссылочка')
  assert.deepEqual(singleEdit.slice(0, 3), original.slice(0, 3))
  assert.equal(singleEdit[3].href, link.href)
  assert.ok(singleEdit[3].content.every(part => part.styles.italic))
  const boldEdit = amendMindMapText(original, '🧠Приём Ссылка')
  assert.deepEqual(boldEdit.at(-1), link)
  assert.ok(boldEdit.slice(1, -2).every(part => part.styles.bold))
})
test('new text at the end of a mind map hyperlink does not extend it', () => {
  const link = { type: 'listvaPageLink', props: { pageId: 'target' }, content: [text('Заметка')] }
  assert.deepEqual(amendMindMapText([link], 'Заметка рядом'), [link, text(' рядом')])
  assert.deepEqual(amendMindMapText([link], ''), [])
})
