window.chrome.webview.postMessage(window.inlifePortableUpdates === true ? 'trusted-ready' : 'trusted-missing')
window.addEventListener('message',event=>{
  if(event.data?.probe !== 'widget-native' || event.origin !== 'null' || event.source===window) return
  const p=event.data
  window.chrome.webview.postMessage(['probe',p.parentBlocked,p.storageBlocked,p.noHostFlags,p.bridgePresent,p.bridgeAttempted].join(':'))
})
const html='<script>const denied=f=>{try{f();return false}catch{return true}};const result={probe:"widget-native",parentBlocked:denied(()=>top.document.body),storageBlocked:denied(()=>localStorage.length),noHostFlags:window.inlifePortableUpdates!==true,bridgePresent:!!window.chrome?.webview,bridgeAttempted:false};try{if(result.bridgePresent){result.bridgeAttempted=true;window.chrome.webview.postMessage("widget-untrusted")}}catch{};top.postMessage(result,"*")</script>'
const frame=document.querySelector('#wrapper')
frame.addEventListener('load',()=>frame.contentWindow.postMessage({type:'inlife:html-widget',html},'*'))
