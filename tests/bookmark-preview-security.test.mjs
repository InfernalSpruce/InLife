import assert from 'node:assert/strict'
import { test } from 'node:test'
import preview from '../server/bookmark-preview.cjs'

async function request({method='POST',headers={'content-type':'application/json'},body,chunks=[]}={}) {
 const req={method,headers,body,async *[Symbol.asyncIterator](){yield* chunks}}
 const res={statusCode:200,headers:{},setHeader(key,value){this.headers[key.toLowerCase()]=value},end(value){this.value=value;this.ended=true}}
 await preview(req,res)
 assert.ok(res.ended);assert.equal(res.headers['cache-control'],'no-store');assert.equal(res.headers['x-content-type-options'],'nosniff')
 return res
}

test('bookmark preview rejects non-POST and cross-site/form requests', async()=>{
 const get=await request({method:'GET'});assert.equal(get.statusCode,405);assert.equal(get.headers.allow,'POST')
 assert.equal((await request({headers:{'content-type':'application/json','sec-fetch-site':'cross-site'}})).statusCode,400)
 assert.equal((await request({headers:{'content-type':'text/plain'}})).statusCode,400)
})

test('bookmark preview rejects oversized bodies before attempting network requests', async()=>{
 assert.equal((await request({headers:{'content-type':'application/json','content-length':'5000'}})).statusCode,413)
 assert.equal((await request({chunks:[Buffer.alloc(4097)]})).statusCode,413)
})

test('bookmark preview rejects unsafe URL types and private literal or local hosts without DNS', async()=>{
 for(const url of ['file:///C:/test','ftp://example.com/','http://127.0.0.1/','https://[::1]/','http://169.254.169.254/','http://10.1.1.1/','https://example.local/','https://localhost/','https://user:pass@example.com/','https://example.com:8443/','https://example.com/'+ 'x'.repeat(2048)]){
  const res=await request({body:{url}});assert.equal(res.statusCode,204,url);assert.equal(res.value,undefined)
 }
})

test('bookmark preview preserves quoted angle brackets and escaped titles', async t => {
 const { createRequire } = await import('node:module')
 const { Readable } = await import('node:stream')
 const { EventEmitter } = await import('node:events')
 const require = createRequire(import.meta.url)
 const dns = require('node:dns/promises'), http = require('node:http')
 t.mock.method(dns,'lookup',async()=>[{address:'93.184.216.34',family:4}])
 let html = '<head><meta property="og:title" content="A > B &amp; C"><title>Fallback</title></head>'
 t.mock.method(http,'get',(_url,_options,callback)=>{
   const response=Readable.from([Buffer.from(html)])
   response.statusCode=200;response.headers={'content-type':'text/html; charset=utf-8'}
   queueMicrotask(()=>callback(response))
   return new EventEmitter()
 })
 const path=require.resolve('../server/bookmark-preview.cjs')
 delete require.cache[path]
 const mockedPreview=require(path)
 t.after(()=>delete require.cache[path])
 async function read(){
   const req={method:'POST',headers:{'content-type':'application/json'},body:{url:'http://example.com/'}}
   const res={statusCode:200,setHeader(){},end(data){this.data=data}}
   await mockedPreview(req,res)
   assert.equal(res.statusCode,200)
   return JSON.parse(res.data).title
 }
 assert.equal(await read(),'A > B & C')
 html='<head><title>Price < 100 &amp; available</title></head>'
 assert.equal(await read(),'Price < 100 & available')
})
