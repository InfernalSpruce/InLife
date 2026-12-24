import assert from 'node:assert/strict'
const [vitePort='5194',cdpPort='9240']=process.argv.slice(2)
const page=(await (await fetch('http://127.0.0.1:'+cdpPort+'/json/list')).json()).find(x=>x.type==='page')
const ws=new WebSocket(page.webSocketDebuggerUrl)
await new Promise(r=>ws.onopen=r)
let id=0
function call(method,params={}) {return new Promise((resolve,reject)=>{let n=++id;const listener=e=>{const d=JSON.parse(e.data);if(d.id!==n)return;ws.removeEventListener('message',listener);d.error?reject(d.error):resolve(d.result)};ws.addEventListener('message',listener);ws.send(JSON.stringify({id:n,method,params}))})}
async function ev(expression){const r=await call('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});if(r.exceptionDetails)throw Error(r.exceptionDetails.exception?.description??r.exceptionDetails.text);return r.result.value}
const wait=ms=>new Promise(r=>setTimeout(r,ms))
async function until(expression){for(let i=0;i<80;i++){if(await ev(expression))return;await wait(100)}throw Error(expression+' body: '+await ev('document.body.innerText.slice(0,2000)'))}
try {
  await call('Page.navigate',{url:'http://127.0.0.1:'+vitePort+'/tests/fixtures/board-lanes.html'})
  await until("document.querySelectorAll('.board-lane-title').length===2")
  for(const width of [1280,390]) {
    await call('Emulation.setDeviceMetricsOverride',{width,height:800,deviceScaleFactor:1,mobile:false})
    await wait(100)
    for (const theme of ['dark','light']) {
      await ev('window.setBoardTheme('+JSON.stringify(theme)+')'); await wait(100)
      const results=await ev(`(()=>{const s=document.querySelector('.board-scroll');s.scrollLeft=0;const titles=[...s.querySelectorAll('.board-lane-title')];const xs=()=>titles.map(t=>t.getBoundingClientRect().left);const start=xs();const column=s.querySelector(".board-column").getBoundingClientRect().left;const scroll=s.getBoundingClientRect().left;const gap=titles.map(t=>t.nextElementSibling.getBoundingClientRect().top-t.getBoundingClientRect().bottom);const cardGaps=[...s.querySelectorAll('.board-column-title')].map(t=>t.nextElementSibling?.getBoundingClientRect().top-t.getBoundingClientRect().bottom);const range=s.scrollWidth-s.clientWidth;s.scrollLeft=range;return {start,end:xs(),column,scroll,gap,cardGaps,range,actual:s.scrollLeft}})()`)
      console.log(width,theme,results)
      assert.ok(results.range>300 && results.actual>300)
      results.start.forEach((v,i)=>assert.ok(Math.abs(v-results.end[i])<=1,'Group label must remain anchored even on a shorter lane'))
      results.gap.forEach(v=>assert.ok(v>=12,'Space between lane label and board columns in the real editor'))
      results.cardGaps.forEach(v=>assert.ok(v>=10,'Space between column heading and first record'))
    }
  }
  console.log('PASS board lane titles anchored and separated at both widths and themes')
} finally { ws.close() }
