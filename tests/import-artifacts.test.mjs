import test from 'node:test'
import assert from 'node:assert/strict'
import {scanImportArtifacts, cleanImportArtifacts} from '../src/importArtifacts.ts'

const styled = text => ({type:'text',text,styles:{bold:true}})
const page = {id:'p',title:'副本 Курс 文', blocks:[
  {type:'paragraph',content:[styled('Привет 文'),styled(' мир')]},
  {type:'heading',content:'副本 Course'},
  {type:'paragraph',content:'中文'},
  {type:'paragraph',content:'学习中文 учебный пример'},
  {type:'paragraph',content:'https://example.test/文'},
  {type:'paragraph',content:[{type:'link',href:'https://example.test/文',content:[styled('Пример 文')]}]},
  {type:'codeBlock',content:'var 文 = 1'},
  {type:'listvaFormula',content:'x 文'},
  {type:'table',content:{type:'tableContent',rows:[{cells:[[styled('Text 文')]]}]}},
  {type:'image',props:{name:'Фото 文',url:'https://example.test/文'}},
  {type:'listvaCallout',children:[{type:'paragraph',content:'Text 文'}]},
],databaseIds:[],icon:''}
const workspace = {schema:1,pages:[page,{...page,id:'trashed',trashed:true}],databases:[{rows:[{cells:{a:'text 文'}}]}]}
test('scan isolates candidates and preserves actual foreign text, links, code, cells and files',()=>{
 const found=scanImportArtifacts(workspace)
 assert.deepEqual(Object.fromEntries(found.map(a=>[a.key,a.count])),{'copy:副本':1,'mixed:文':2,'text:副本':1,'text:文':1,'text:中文':1,'mixed:学习中文':1})
 const clean=cleanImportArtifacts(workspace,new Set(['copy:副本','text:中文','text:学习中文']))
 assert.equal(clean.pages[0].title,page.title)
 assert.equal(clean.pages[0].blocks[1].content,' Course')
 assert.equal(clean.pages[0].blocks[2],page.blocks[2])
 assert.equal(clean.pages[0].blocks[3],page.blocks[3])
 assert.equal(clean.pages[1],workspace.pages[1])
 assert.equal(clean.databases,workspace.databases)
 assert.equal(cleanImportArtifacts(workspace,new Set()),workspace)
 const mixed=cleanImportArtifacts(clean,new Set(['mixed:文']))
 assert.equal(mixed.pages[0].title,page.title)
 assert.deepEqual(mixed.pages[0].blocks[0].content,[styled('Привет '),styled(' мир')])
 for(let i=4;i<=9;i++)assert.equal(mixed.pages[0].blocks[i],page.blocks[i])
 assert.equal(mixed.pages[0].blocks[10].children[0].content,'Text ')
 assert.equal(page.blocks[0].content[0].text,'Привет 文')
})

test('possible copy titles require explicit, individual selection; mixed and pure names are protected',()=>{
 const titles=['副本_Название','副本 Course','副本工作计划','Русский 文','中文']
 const source={...workspace,pages:titles.map((title,i)=>({...page,id:'page-'+i,title,blocks:[]}))}
 const artifacts=scanImportArtifacts(source)
 const chosen=artifacts.find(a=>a.kind==='title'&&a.text===titles[0])
 assert.equal(chosen.sample,'副本_Название → Название')
 assert.equal(artifacts.filter(a=>a.kind==='title').length,2)
 assert.equal(cleanImportArtifacts(source,new Set(['copy:副本','mixed:文','text:中文'])),source)
 assert.deepEqual(cleanImportArtifacts(source,new Set([chosen.key])).pages.map(p=>p.title),['Название',...titles.slice(1)])
 const renamed={...source,pages:[{...source.pages[0],title:'副本 New name'},...source.pages.slice(1)]}
 assert.equal(cleanImportArtifacts(renamed,new Set([chosen.key])),renamed)
})

test('isolated rich text runs use parent paragraph context while preserving styles and Japanese',()=>{
 const source={...workspace,pages:[{...page,title:'Title',blocks:[
   {type:'paragraph',content:[styled('副本'),styled(' Course')]},
   {type:'paragraph',content:[styled('漢字'),styled('かな Japanese')]},
   {type:'paragraph',content:[styled('中文'),styled(' 示例')]},
   {type:'paragraph',content:[styled('https://'),styled('example.test/文'),styled(' example')]},
 ]}]}
 const artifacts=scanImportArtifacts(source)
 assert.deepEqual(Object.fromEntries(artifacts.map(a=>[a.key,a.count])),{'copy:副本':1,'text:中文':1,'text:示例':1,'text:漢字':1})
 assert.equal(artifacts.find(a=>a.key==='copy:副本').sample,'副本 Course')
 const result=cleanImportArtifacts(source,new Set(['copy:副本','text:漢字','text:中文']))
 assert.deepEqual(result.pages[0].blocks[0].content,[styled(' Course')])
 for(let i=1;i<4;i++)assert.equal(result.pages[0].blocks[i],source.pages[0].blocks[i])
})
