import assert from 'node:assert/strict'
import { test } from 'node:test'
import { rolldown } from 'rolldown'
const bundle = await rolldown({ input: './src/columnCalculations.ts' })
const { output } = await bundle.generate({ format: 'es', codeSplitting: false })
await bundle.close()
const { calculateColumn } = await import('data:text/javascript;base64,' + Buffer.from(output[0].code).toString('base64'))
const calc = (mode, values) => calculateColumn(mode, values, value => value)
const numberFormat = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 8 })
test('column average remains finite when the intermediate sum overflows', () => {
  assert.equal(calc('average', [1e308, 1e308]), numberFormat.format(1e308))
  assert.equal(calc('average', [-1e308, -1e308]), numberFormat.format(-1e308))
  assert.equal(calc('average', [1e308, 1e308, -1e308, -1e308]), numberFormat.format(0))
  assert.equal(calc('sum', [1e308, 1e308]), '\u2014')
  assert.equal(calc('average', [1, 2, 3, undefined, 'non-number']), numberFormat.format(2))
  assert.equal(calc('average', [undefined, 'not a number']), '\u2014')
})
test('column totals keep false, zero and explicit multi-select sets distinct from empty cells', () => {
  assert.equal(calc('filled', [false, 0, '', [], undefined, ['a']]), '3')
  assert.equal(calc('checked', [true, false, undefined]), '1')
  assert.equal(calc('unique', [['a','b'], ['b','a','a'], ['c'], []]), '2')
  assert.equal(calc('count', [false, 0, undefined]), '3')
})
