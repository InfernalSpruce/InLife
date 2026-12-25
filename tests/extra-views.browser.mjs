import assert from 'node:assert/strict'
const [vitePort='5195',cdpPort='9241']=process.argv.slice(2)
const page=(await (await fetch('http://127.0.0.1:'+cdpPort+'/json/list')).json()).find(x=>x.type==='page')
const ws=new WebSocket(page.webSocketDebuggerUrl)
await new Promise(r=>ws.onopen=r)
let id=0
function call(method,params={}) {return new Promise((resolve,reject)=>{let n=++id;const listener=e=>{const d=JSON.parse(e.data);if(d.id!==n)return;ws.removeEventListener('message',listener);d.error?reject(d.error):resolve(d.result)};ws.addEventListener('message',listener);ws.send(JSON.stringify({id:n,method,params}))})}
async function ev(expression){const r=await call('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});if(r.exceptionDetails)throw Error(r.exceptionDetails.exception?.description??r.exceptionDetails.text);return r.result.value}
const wait=ms=>new Promise(r=>setTimeout(r,ms))
async function until(expression){for(let i=0;i<80;i++){if(await ev(expression))return;await wait(100)}throw Error(expression)}
async function click(selector){await until('!!document.querySelector('+JSON.stringify(selector)+')');await ev('document.querySelector('+JSON.stringify(selector)+').click()');await wait(180)}
const visiblePopup=() => ev("[...document.querySelectorAll('.view-panel-rules .settings-select-options')].filter(e=>getComputedStyle(e).display!=='none').length")
try {
  await call('Page.enable');await call('Network.enable');await call('Network.setBlockedURLs',{urls:['https://*']})
  await call('Emulation.setDeviceMetricsOverride',{width:1280,height:840,deviceScaleFactor:1,mobile:false})
  await call('Page.navigate',{url:'http://127.0.0.1:'+vitePort+'/tests/fixtures/extra-views.html'})
  await until("document.querySelectorAll('.timeline-bar').length===2")
  assert.equal(await ev("document.querySelectorAll('.timeline-no-date').length"),1)
  assert.ok(await ev("document.querySelectorAll('.timeline-axis time').length>4"))
  assert.equal(await ev("document.querySelectorAll('.timeline-group').length"),2)
  const width=await ev("Math.max(...Array.from(document.querySelectorAll('.timeline-bar'),e=>parseFloat(e.style.width)))")
  assert.ok(width>15,'embedded end date should produce a long bar')
  const anchored=await ev("(()=>{const s=document.querySelector('.timeline-scroll'),n=document.querySelector('.timeline-name'),l=n.getBoundingClientRect().left;s.scrollLeft=400;return [l,n.getBoundingClientRect().left,s.scrollLeft]})()")
  assert.ok(anchored[2]>100)
  assert.ok(Math.abs(anchored[0]-anchored[1])<1)
  await click('.timeline-bar')
  assert.equal(await ev("document.querySelector('#opened').textContent"),'p2')
  await click('.timeline-controls .settings-select')
  await click('.settings-select-options:popover-open [role=option]:last-child')
  await until("JSON.parse(document.querySelector('#views').textContent)[0].timelineScale==='month'")
  await click('.view-settings-trigger')
  await click('.view-settings-panel button[aria-label="Дата окончания"]')
  await click('.settings-select-options:popover-open [role=option]:last-child')
  await until("JSON.parse(document.querySelector('#views').textContent)[0].endFieldId==='end'")
  await click('.view-config-tabs [aria-label="Фильтр"]')
  await until("!!document.querySelector('.filter-group')")
  assert.equal(await visiblePopup(),0,'closed popovers must not consume layout')
  const before=await ev("document.querySelector('.filter-group').offsetHeight")
  assert.ok(before<195,'compact group should fit in 195 pixels, got '+before)
  await click('.filter-group .rule-line .settings-select')
  await until("!!document.querySelector('.settings-select-options:popover-open')")
  assert.equal(await visiblePopup(),1)
  let height=await ev("document.querySelector('.settings-select-options:popover-open').getBoundingClientRect().height")
  assert.ok(height<=281,'popover height is bounded')
  assert.equal(await ev("document.querySelector('.filter-group').offsetHeight"),before,'popover should not change flow')
  await click('.settings-select-options:popover-open [role=option]:nth-child(2)')
  await until("JSON.parse(document.querySelector('#views').textContent)[0].filterGroups[0].rules[0].fieldId==='start'")
  assert.equal(await visiblePopup(),0)
  await click('.settings-header .icon-button')
  for(const name of ['list','gallery','feed','chart','dashboard','map','form']) {
    await click('[data-test-view='+name+']')
    await until("!!document.querySelector("+JSON.stringify({list:'.database-record-list',gallery:'.view-cards-gallery',feed:'.view-cards-feed',chart:'.view-chart',dashboard:'.view-dashboard',map:'.database-map',form:'.view-entry-form'}[name])+")")
    if(['list','gallery','feed'].includes(name))assert.ok(await ev("document.querySelectorAll('.view-card-properties').length===3"))
    if(name==='map'){
      assert.equal(await ev("document.querySelectorAll('.leaflet-interactive').length"),1)
      await click('.leaflet-control-zoom-in')
      await wait(400)
      await ev("window.__mapPane=document.querySelector('.leaflet-map-pane')")
      await click('.view-settings-trigger')
      assert.ok(await ev("window.__mapPane===document.querySelector('.leaflet-map-pane')"),'opening view settings must not reset the map')
      await click('.settings-header .icon-button')
      assert.ok(await ev("window.__mapPane===document.querySelector('.leaflet-map-pane')"))
    }
    if(name==='form'){await ev("document.querySelector('.view-entry-form input[required]').focus()");await call('Input.insertText',{text:'New task'});await click('.view-entry-form button[type=submit],.view-entry-form button.primary');await until("document.querySelector('#opened').textContent==='created:New task'")}
    if(['chart','dashboard'].includes(name))assert.equal(await ev("[...document.querySelectorAll('.view-chart li strong')].map(e=>Number(e.textContent)).reduce((a,b)=>a+b,0)"),12)
  }
  await click('[data-test-view=timeline]')
  for(const theme of ['light','dark']){
    await ev('document.documentElement.dataset.theme='+JSON.stringify(theme))
    for(const viewport of [{width:1280,height:840},{width:390,height:700}]){
      await call('Emulation.setDeviceMetricsOverride',{...viewport,deviceScaleFactor:1,mobile:false})
      await wait(250)
      await click('.view-settings-trigger')
      await click('.view-config-tabs [aria-label="Фильтр"]')
      assert.equal(await visiblePopup(),0)
      await click('.filter-group .rule-line .settings-select')
      await until("!!document.querySelector('.settings-select-options:popover-open')")
      const m=await ev("(()=>{const p=document.querySelector('.settings-select-options:popover-open').getBoundingClientRect();return [p.left,p.right,p.top,p.bottom,innerWidth,innerHeight]})()")
      assert.ok(m[0]>=0&&m[1]<=m[4]+1&&m[2]>=0&&m[3]<=m[5]+1)
      await click('.settings-select-options:popover-open [aria-selected=true]')
      await click('.settings-header .icon-button')
      assert.ok(await ev("document.documentElement.scrollWidth<=innerWidth+2"))
    }
  }
  console.log('PASS timeline scale/group ranges, sticky name, filter persistence, no closed popup layout, theme and width, all seven extra views')
} finally { await call('Browser.close').catch(()=>{});ws.close() }
