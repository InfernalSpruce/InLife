import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readFile } from 'node:fs/promises'
import { rolldown } from 'rolldown'
import { canRunHtmlWidget, htmlWidgetHeight, htmlWidgetWidth, HTML_WIDGET_PRIVATE, HTML_WIDGET_EXPORT, MAX_HTML_WIDGET_LENGTH } from '../src/htmlWidgetPolicy.ts'
import { appSecurityPath, browserSecurityHeaders, widgetSecurityPolicy, widgetSecurityHeaders, widgetFramePath } from '../scripts/browser-security-headers.mjs'

test('HTML widget boundaries reject invalid source and clamp its frame height', () => {
  assert.equal(canRunHtmlWidget('<button>Test</button>'), true)
  assert.equal(canRunHtmlWidget('  '), false)
  assert.equal(canRunHtmlWidget(null), false)
  assert.equal(canRunHtmlWidget('x'.repeat(MAX_HTML_WIDGET_LENGTH + 1)), false)
  assert.equal(htmlWidgetHeight(100), 120)
  assert.equal(htmlWidgetHeight(1500), 1200)
  assert.equal(htmlWidgetHeight(Infinity), 320)
  assert.equal(htmlWidgetWidth(0), 0)
  assert.equal(htmlWidgetWidth(Infinity), 0)
  assert.equal(htmlWidgetWidth(50), 120)
  assert.equal(htmlWidgetWidth(2000), 1600)
})

test('relaxed inline script is confined to the dedicated widget document in all builds', async () => {
  const app = new RegExp('^' + appSecurityPath + '$')
  assert.equal(app.test('/index.html'), true)
  assert.equal(app.test(widgetFramePath), false)
  assert.match(browserSecurityHeaders['Content-Security-Policy'], /script-src 'self' https:/)
  assert.doesNotMatch(browserSecurityHeaders['Content-Security-Policy'].split(';').find(d => d.includes('script-src')), /unsafe-inline/)
  assert.match(widgetSecurityHeaders['Content-Security-Policy'], /sandbox allow-scripts/)
  assert.doesNotMatch(widgetSecurityHeaders['Content-Security-Policy'], /allow-same-origin/)
  assert.match(widgetSecurityPolicy, /default-src 'none'.*connect-src 'none'.*form-action 'none'/)
  const frame = await readFile(new URL('../public/html-widget-frame.html', import.meta.url), 'utf8')
  assert.ok(frame.includes('content="' + widgetSecurityPolicy + '"'))
  assert.ok(frame.includes('data.html.length > ' + MAX_HTML_WIDGET_LENGTH))
  assert.ok(frame.includes('sandbox="allow-scripts"'))
  assert.ok(frame.includes('event.source !== window.parent'))
  const vercel = JSON.parse(await readFile(new URL('../vercel.json', import.meta.url), 'utf8'))
  assert.equal(vercel.headers.find(route=>route.source===appSecurityPath).headers.find(h=>h.key==='Content-Security-Policy').value, browserSecurityHeaders['Content-Security-Policy'])
  assert.equal(vercel.headers.find(route=>route.source===widgetFramePath).headers.find(h=>h.key==='Content-Security-Policy').value, widgetSecurityHeaders['Content-Security-Policy'])
  const androidBuild = await readFile(new URL('../android/build.ps1', import.meta.url), 'utf8')
  assert.match(androidBuild, /'html-widget-frame.html'/)
  const android = await readFile(new URL('../android/MainActivity.java', import.meta.url), 'utf8')
  assert.match(android, /widgetFrame \? "site\/widget-security-headers.txt"/)
})

const mock = {
  './WebBookmark': 'export const bookmarkUrl = () => undefined, previewImage = () => undefined',
  './storage': 'export const attachmentParts = () => undefined',
}
async function bundleModule(input) {
  const bundle = await rolldown({
    input,
    plugins: [{
      name: 'isolate app storage and bookmark UI',
      resolveId: request => Object.hasOwn(mock, request) ? '\0' + request : null,
      load: id => mock[id.slice(1)] ?? null,
    }],
  })
  const { output } = await bundle.generate({ format: 'es', codeSplitting: false })
  await bundle.close()
  return import('data:text/javascript;base64,' + Buffer.from(output[0].code).toString('base64'))
}

test('published JSON and static documents do not expose or execute widget source, including nested blocks', async () => {
  const { publishedDocument, defaultPresentation } = await bundleModule('./src/sharedDocument.ts')
  const { exportPages } = await bundleModule('./src/pageExport.ts')
  const source = '<script>alert("private-widget-source")</script>'
  const child = {id:'nested',type:'paragraph',content:'visible nested text'}
  const page = {id:'root',title:'Widget',parentId:null,icon:'',databaseIds:[],blocks:[
    {id:'widget',type:'listvaHtmlWidget',props:{html:source,height:320},children:[child]},
  ]}
  const workspace = {schema:1,pages:[page],databases:[]}
  const published = publishedDocument(workspace,page.id,true,defaultPresentation,1)
  assert.equal(published.pages[0].blocks[0].type,'paragraph')
  assert.equal(published.pages[0].blocks[0].content,HTML_WIDGET_PRIVATE)
  assert.equal(published.pages[0].blocks[0].children[0].content,'visible nested text')
  assert.ok(!JSON.stringify(published).includes('private-widget-source'))
  const exported = exportPages(workspace,page,false)
  assert.equal(exported[0].parts[0].runs[0].text, HTML_WIDGET_EXPORT)
  assert.equal(exported[0].parts[0].sections[0].runs[0].text, 'visible nested text')
  assert.ok(!JSON.stringify(exported).includes('private-widget-source'))
  assert.equal(page.blocks[0].props.html,source, 'source remains intact in private workspace')
})

test('native MessagePort setup accepts the host and null WebView origin but rejects iframe messages', async () => {
  const { isNativeMessageSource } = await bundleModule('./src/releaseUpdates.ts')
  const host = {}
  assert.equal(isNativeMessageSource(host, host),true)
  assert.equal(isNativeMessageSource(null, host),true)
  assert.equal(isNativeMessageSource({}, host),false)
  const android = await readFile(new URL('../android/MainActivity.java', import.meta.url), 'utf8')
  assert.ok(android.includes('event.source && event.source !== window'))
  const desktop = await readFile(new URL('../desktop/InLife.cs', import.meta.url), 'utf8')
  assert.ok(desktop.includes('source.AbsolutePath != "/" && source.AbsolutePath != "/index.html"'))
})

test('document export does not let arbitrary text style data overwrite text or inject links', async () => {
  const { inlineRuns } = await bundleModule('./src/pageExport.ts')
  const styled = {type:'text',text:'Original text',styles:{text:'Wrong text',href:'javascript:alert(1)',target:'private',bold:'yes',italic:true}}
  assert.deepEqual(inlineRuns(styled),[{text:'Original text',italic:true}])
  const safe = {type:'link',href:'https://example.test/',content:[{type:'text',text:'Link',styles:{bold:true,underline:true}}]}
  const runs=inlineRuns(safe)
  assert.equal(runs[0].text,'Link');assert.equal(runs[0].href,'https://example.test/')
  assert.equal(runs[0].bold,true);assert.equal(runs[0].underline,true)
  const ref = inlineRuns({type:'listvaPageLink',props:{pageId:'target',keepInline:true},content:'Page title'})[0]
  assert.equal(ref.target,'target');assert.equal(ref.text,'Page title')
  assert.equal(ref.bold,true);assert.equal(ref.underline,true)
  const legacy = inlineRuns({type:'listvaPageLink',props:{pageId:'target'},content:'Custom label'})[0]
  assert.equal(legacy.bold,undefined)
})
