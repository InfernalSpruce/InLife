import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { browserSecurityHeaders, widgetSecurityHeaders, widgetFramePath } from '../scripts/browser-security-headers.mjs'

// Separate origin and isolated Chromium profile; no workspace or cloud data is used.
const [cdpPort = '9239', vitePort = '5179'] = process.argv.slice(2)
const runner = await readFile(new URL('../public/html-widget-frame.html', import.meta.url), 'utf8')
const requests = []
const html = '<!doctype html><meta charset="utf-8"><iframe id="wrapper" sandbox="allow-scripts" src="' + widgetFramePath + '" style="width:400px;height:300px;border:0"></iframe><script src="/test.js"></script>'
const server = createServer((request, response) => {
  const url = new URL(request.url, 'http://localhost')
  if (url.pathname === widgetFramePath) {
    response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', ...(url.searchParams.has('offline') ? {} : widgetSecurityHeaders) })
    return response.end(runner)
  }
  if (url.pathname === '/test.js') {
    response.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8', ...browserSecurityHeaders })
    return response.end('window.results=[];window.addEventListener("message",e=>{if(e.data?.probe==="widget")results.push({...e.data,sender:e.source===window||e.source===null?"host":"frame",messageOrigin:e.origin})});window.secret="workspace-only";')
  }
  if (url.pathname.startsWith('/leak')) {
    requests.push(url.pathname)
    response.writeHead(200, { 'Content-Type': 'text/plain' })
    return response.end('blocked resource')
  }
  response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', ...(url.pathname === '/offline' ? {} : browserSecurityHeaders) })
  if (url.pathname === '/offline') {
    return response.end(html.replace(widgetFramePath, widgetFramePath + '?offline').replace('<meta charset="utf-8">', '<meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="' + browserSecurityHeaders['Content-Security-Policy'].replace("; frame-ancestors 'none'", '') + '">'))
  }
  response.end(html)
})
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
const origin = 'http://127.0.0.1:' + server.address().port
const page = (await (await fetch('http://127.0.0.1:' + cdpPort + '/json/list')).json()).find(x => x.type === 'page')
const socket = new WebSocket(page.webSocketDebuggerUrl)
await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject })
let requestId = 0
function call(method, params = {}) {
  const id = ++requestId
  return new Promise((resolve, reject) => {
    const listener = event => {
      const result = JSON.parse(event.data)
      if (result.id !== id) return
      socket.removeEventListener('message', listener)
      result.error ? reject(result.error) : resolve(result.result)
    }
    socket.addEventListener('message', listener)
    socket.send(JSON.stringify({ id, method, params }))
  })
}
async function evaluate(expression) {
  const result = await call('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
  if (result.exceptionDetails) throw Error(result.exceptionDetails.exception?.description ?? result.exceptionDetails.text)
  return result.result.value
}
const wait = ms => new Promise(resolve => setTimeout(resolve, ms))
async function until(expression, label) {
  for (let attempt = 0; attempt < 90; attempt++) {
    const result = await evaluate(expression)
    if (result) return result
    await wait(100)
  }
  throw Error('Timed out: ' + label + '\n' + await evaluate('document.body.innerText.slice(0,1200) + " / " + (document.activeElement?.outerHTML.slice(0,500)??"")'))
}
async function click(x, y) {
  await call('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', buttons: 1, clickCount: 1 })
  await call('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', buttons: 0, clickCount: 1 })
}
async function clickWhere(expression, label) {
  const rect = await until(expression, label)
  await click(rect.x + rect.width / 2, rect.y + rect.height / 2)
}
const probeHtml = (base, marker = 'initial') => '<style>body{margin:0}button{position:absolute;left:8px;top:8px;width:120px;height:36px}</style>' +
  '<button id="probe-button" onclick="top.postMessage({probe:\'widget\',action:\'click\'},\'*\')">Click</button>' +
  '<script>' +
  'const denied=f=>{try{f();return false}catch{return true}};const url=' + JSON.stringify(base) + ';' +
  'top.postMessage({probe:"widget",action:' + JSON.stringify(marker) + ',opaque:self.origin==="null",parentBlocked:denied(()=>parent.document.body),topBlocked:denied(()=>top.secret),storageBlocked:denied(()=>localStorage.length),cookieBlocked:denied(()=>document.cookie),topNavigationBlocked:denied(()=>top.location.href=url+"/leak-top")},"*");' +
  'fetch(url+"/leak-fetch").catch(()=>{});const img=new Image();img.src=url+"/leak-image";document.body.append(img);const s=document.createElement("script");s.src=url+"/leak-script";document.body.append(s);const f=document.createElement("form");f.action=url+"/leak-form";document.body.append(f);f.submit();const nav=document.createElement("button");nav.style.left="140px";nav.textContent="Navigate";nav.onclick=()=>{top.postMessage({probe:"widget",action:"navigate"},"*");location.href=url+"/leak-navigation"};document.body.append(nav);' +
  '</script>'
try {
  for (const endpoint of ['/production', '/offline']) {
    await call('Page.navigate', { url: origin + endpoint })
    await until("typeof window.results!=='undefined' && document.readyState==='complete'", endpoint)
    const source = probeHtml(origin)
    await evaluate('document.querySelector("#wrapper").contentWindow.postMessage({type:"inlife:html-widget",html:' + JSON.stringify(source) + '},"*")')
    const result = await until("window.results.find(item=>item.action==='initial')", 'widget code runs under ' + endpoint + ' headers')
    assert.deepEqual(result, { probe: 'widget', action: 'initial', opaque: true, parentBlocked: true, topBlocked: true, storageBlocked: true, cookieBlocked: true, topNavigationBlocked: true, sender: 'frame', messageOrigin: 'null' })
    const rect = await evaluate('document.querySelector("#wrapper").getBoundingClientRect().toJSON()')
    await click(rect.x + 25, rect.y + 20)
    await until("window.results.some(item=>item.action==='click')", 'interactive click inside isolated widget')
    await click(rect.x + 180, rect.y + 20)
    await until("window.results.some(item=>item.action==='navigate')", 'widget attempts self-navigation')
    await wait(250)
    assert.deepEqual(requests, [], 'CSP must block network resources and navigation')
    console.log('PASS', endpoint, 'inline HTML/CSS/JS and button interaction; origin, resources and top navigation isolated')
  }
  await call('Page.navigate', { url: 'http://127.0.0.1:' + vitePort + '/tests/fixtures/html-widget.html' })
  await until("!!document.querySelector('[data-id=starter].bn-block .bn-inline-content') && !!window.widgetBlocks", 'editor fixture')
  assert.equal(await evaluate("document.querySelectorAll('.html-widget-preview').length"), 0, 'stored scripts do not start automatically')
  assert.equal(await evaluate("window.results.length"), 0)
  const storedButton = "Array.from(document.querySelectorAll('[data-id=stored] .html-widget-toolbar button')).find(e=>e.textContent.includes('Запустить'))?.getBoundingClientRect().toJSON()"
  await clickWhere(storedButton, 'stored widget Run button')
  await until("window.results.some(item=>item.action==='stored')", 'explicit launch of stored widget')
  await clickWhere("Array.from(document.querySelectorAll('[data-id=stored] .html-widget-toolbar button')).find(e=>e.textContent.includes('Остановить'))?.getBoundingClientRect().toJSON()", 'stored widget Stop button')
  assert.equal(await evaluate("document.querySelectorAll('.html-widget-preview').length"), 0)
  await clickWhere("document.querySelector('[data-id=starter].bn-block .bn-inline-content')?.getBoundingClientRect().toJSON()", 'empty paragraph')
  await call('Input.dispatchKeyEvent', { type: 'keyDown', key: '/', code: 'Slash', text: '/' })
  await call('Input.dispatchKeyEvent', { type: 'keyUp', key: '/', code: 'Slash' })
  await until("!!document.querySelector('[data-block-icon=code_block] svg') && !!document.querySelector('[data-block-icon=htmlWidget] svg')", 'code and HTML icons')
  assert.notEqual(await evaluate("document.querySelector('[data-block-icon=code_block] svg').outerHTML"),await evaluate("document.querySelector('[data-block-icon=htmlWidget] svg').outerHTML"))
  await wait(100)
  await call('Input.insertText', { text: 'html' })
  await clickWhere("Array.from(document.querySelectorAll('[role=option],[role=menuitem]')).find(e=>e.textContent.trim()==='HTML-виджет')?.getBoundingClientRect().toJSON()", 'HTML slash menu option')
  await until("window.widgetBlocks.some(block=>block.type==='listvaHtmlWidget' && block.id!=='stored')", 'widget block inserted via slash menu')
  const pasteButton = "Array.from(document.querySelectorAll('.html-widget-toolbar button')).find(e=>e.textContent.includes('Вставить HTML'))?.getBoundingClientRect().toJSON()"
  await clickWhere(pasteButton, 'Paste HTML button')
  await until("!!document.querySelector('.html-widget-dialog[open] textarea')", 'HTML source dialog')
  const source = probeHtml(origin, 'created')
  await evaluate("document.querySelector('.html-widget-dialog textarea').focus()")
  await call('Input.insertText', { text: source })
  const beforeSave=await evaluate("({value:document.querySelector('.html-widget-dialog textarea')?.value, active:document.activeElement?.tagName, disabled:document.querySelector('.html-widget-dialog button[type=submit]')?.disabled, rect:document.querySelector('.html-widget-dialog button[type=submit]')?.getBoundingClientRect().toJSON(), viewport:{w:innerWidth,h:innerHeight}})")
  assert.equal(beforeSave.value,source)
  assert.equal(beforeSave.disabled,false)
  await evaluate("document.querySelector('.html-widget-dialog button[type=submit]').scrollIntoView({block:'center'})")
  await clickWhere("document.querySelector('.html-widget-dialog button[type=submit]')?.getBoundingClientRect().toJSON()", 'save HTML')
  await wait(300)
  await until("window.results.some(item=>item.action==='created')", 'manual creation runs widget immediately')
  const saved = await evaluate("window.widgetBlocks.find(block=>block.type==='listvaHtmlWidget' && block.id!=='stored')")
  assert.equal(saved.props.html, source)
  assert.equal(saved.props.height, 320)
  const iframe = await evaluate("document.querySelector('.html-widget-preview').getBoundingClientRect().toJSON()")
  await click(iframe.x + 25, iframe.y + 20)
  await until("window.results.some(item=>item.action==='click')", 'interactive application widget')
  const beforeSize = await evaluate("document.querySelector('.html-widget-preview').getBoundingClientRect().toJSON()")
  const launchCount = await evaluate("window.results.filter(item=>item.action==='created').length")
  async function dragGrip(selector, dx, dy) {
    const rect = await evaluate("(()=>{const e=document.querySelector("+JSON.stringify(selector)+");e.scrollIntoView({block:'center'});return e.getBoundingClientRect().toJSON()})()")
    const x=rect.x+rect.width/2, y=rect.y+rect.height/2
    await call('Input.dispatchMouseEvent',{type:'mouseMoved',x,y})
    await call('Input.dispatchMouseEvent',{type:'mousePressed',x,y,button:'left',buttons:1,clickCount:1})
    await call('Input.dispatchMouseEvent',{type:'mouseMoved',x:x+dx,y:y+dy,button:'left',buttons:1})
    await call('Input.dispatchMouseEvent',{type:'mouseReleased',x:x+dx,y:y+dy,button:'left',buttons:0,clickCount:1})
  }
  await dragGrip('.html-widget-width-grip', -100, 0)
  await until("window.widgetBlocks.find(block=>block.id==="+JSON.stringify(saved.id)+").props.width > 0", 'drag commits width')
  const widthAfter=await evaluate("window.widgetBlocks.find(block=>block.id==="+JSON.stringify(saved.id)+").props.width")
  assert.ok(Math.abs(widthAfter-(beforeSize.width-98))<12, 'width changes by drag delta')
  await dragGrip('.html-widget-height-grip', 0, 60)
  await until("window.widgetBlocks.find(block=>block.id==="+JSON.stringify(saved.id)+").props.height===380", 'drag commits height')
  assert.equal(await evaluate("document.querySelector('.html-widget-preview').getBoundingClientRect().height"),380)
  assert.equal(await evaluate("window.results.filter(item=>item.action==='created').length"),launchCount,'resizing does not reload script')
  await evaluate("document.querySelector('.html-widget-height-grip').focus()")
  await call('Input.dispatchKeyEvent',{type:'keyDown',key:'ArrowUp',code:'ArrowUp',windowsVirtualKeyCode:38})
  await call('Input.dispatchKeyEvent',{type:'keyUp',key:'ArrowUp',code:'ArrowUp',windowsVirtualKeyCode:38})
  await until("window.widgetBlocks.find(block=>block.id==="+JSON.stringify(saved.id)+").props.height===370", 'keyboard commits height')
  await call('Emulation.setDeviceMetricsOverride',{width:390,height:850,deviceScaleFactor:1,mobile:false})
  await wait(250)
  assert.ok(await evaluate("document.querySelector('.html-widget').getBoundingClientRect().width <= document.querySelector('.html-widget').parentElement.clientWidth"),'saved width fits narrow editor')
  await call('Emulation.clearDeviceMetricsOverride')
  await wait(200)
  const editButton = "Array.from(document.querySelectorAll('.html-widget-toolbar button')).filter(e=>e.textContent.includes('Изменить код')).find(e=>!e.closest('[data-id=stored]'))?.getBoundingClientRect().toJSON()"
  await clickWhere(editButton, 'edit HTML code')
  assert.equal(await evaluate("document.querySelector('.html-widget-dialog textarea').value"), source)
  await clickWhere("document.querySelector('.html-widget-dialog button[type=button][aria-label=Закрыть]')?.getBoundingClientRect().toJSON()", 'close editor')
  assert.equal(await evaluate("document.querySelectorAll('.html-widget-preview').length"), 1, 'cancel leaves widget active')
  await evaluate('window.changeWidget(' + JSON.stringify(saved.id) + ',"<button>Remote change</button>")')
  await until("!document.querySelector('.html-widget-preview')", 'changed synchronized source stops')
  await evaluate('window.changeWidget(' + JSON.stringify(saved.id) + ',' + JSON.stringify(source) + ')')
  await wait(150)
  assert.equal(await evaluate("document.querySelectorAll('.html-widget-preview').length"),0,'restored source still needs explicit launch')
  const roundTrip = await evaluate('window.widgetRoundTrip(' + JSON.stringify(source) + ')')
  assert.equal(roundTrip.activeScript, false, 'clipboard HTML keeps source as escaped text')
  assert.equal(roundTrip.parsed[0].type, 'listvaHtmlWidget')
  assert.equal(roundTrip.parsed[0].props.html, source)
  assert.equal(roundTrip.parsed[0].props.height,440)
  assert.equal(roundTrip.parsed[0].props.width,510)
  console.log('PASS editor: distinct block icons, slash insert, source persistence, drag/keyboard dimensions, responsive sizing, opt-in, clipboard roundtrip')
} finally {
  socket.close()
  server.closeAllConnections()
  await new Promise(resolve => server.close(resolve))
}
