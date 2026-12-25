import assert from 'node:assert/strict'
import { test } from 'node:test'
import { workspacePatch } from '../src/workspacePatch.ts'
const row = (id, value) => ({ id, pageId:'p-'+id, cells:{ value } })
const db = rows => ({ id:'db', name:'Fixture', fields:[], rows })
const workspace = rows => ({ schema:1,pages:[],databases:[db(rows)] })
const rowsOf = patch => patch.databases.changed.db.rows

test('changing a single record patches only that record without sending the entire order', () => {
 const rows=Array.from({length:10000},(_,i)=>row('r'+i,i))
 const after=rows.slice();after[7821]=row('r7821',999)
 const patch=rowsOf(workspacePatch(workspace(rows),workspace(after)))
 assert.deepEqual(Object.keys(patch.changed),['r7821'])
 assert.equal(patch.changed.r7821.cells.value,999)
 assert.equal(patch.order,undefined)
})
test('patch retains reordered rows, deletions, additions and prototype-shaped identifiers safely', () => {
 const a=row('a',1), b=row('b',2), c=row('__proto__',3)
 const patch=rowsOf(workspacePatch(workspace([a,b]),workspace([c,b])))
 assert.deepEqual(patch.order,['__proto__','b'])
 assert.deepEqual(Object.keys(patch.changed),['__proto__'])
 assert.equal(patch.changed['__proto__'].cells.value,3)
 assert.equal(Object.getPrototypeOf(patch.changed),Object.prototype)
 const reordered=rowsOf(workspacePatch(workspace([a,b]),workspace([b,a])))
 assert.deepEqual(reordered.order,['b','a']);assert.deepEqual(reordered.changed,{})
})
test('patch rejects duplicate IDs on either side and ignores equivalent copied data when requested', () => {
 const a=row('a',1), b=row('b',2)
 assert.equal(workspacePatch(workspace([a,a]),workspace([a,b])),undefined)
 assert.equal(workspacePatch(workspace([a,b]),workspace([a,a])),undefined)
 assert.equal(workspacePatch(workspace([a,a]),workspace([a,row('a',4)])),undefined)
 assert.equal(workspacePatch(workspace([a,b]),workspace([row('a',1),row('b',2)]),true).databases,undefined)
})
