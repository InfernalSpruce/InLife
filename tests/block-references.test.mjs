import test from 'node:test'
import assert from 'node:assert/strict'
import { blockPath, blockReferenceLabel, resolveBlockReference } from '../src/blockReferences.ts'

test('block references keep precise nested targets and shorten display texts', () => {
 const block = {id:'child',content:[{type:'text',text:'One two three four five six seven eight nine',styles:{}}]}
 const page = {id:'p',blocks:[{id:'parent',children:[block]}]}
 const getPage = id => id === 'p' ? page : undefined
 const href = id => 'https://app.test/?space=one#'+id
 assert.deepEqual(blockPath(page.blocks,'child'),[0,0])
 assert.equal(blockReferenceLabel(block),'One two three four five six seven…')
 assert.deepEqual(resolveBlockReference('https://app.test/?space=one&block=child#p',getPage,href),{pageId:'p',blockId:'child',label:'One two three four five six seven…'})
 assert.equal(resolveBlockReference('https://app.test/?space=other&block=child#p',getPage,href),undefined)
 assert.equal(resolveBlockReference('https://other.test/?space=one&block=child#p',getPage,href),undefined)
 assert.equal(resolveBlockReference('https://app.test/?space=one&block=missing#p',getPage,href),undefined)
})
