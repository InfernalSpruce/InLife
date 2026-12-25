import { useState } from 'react'
import { createRoot } from 'react-dom/client'
import { ImageAsset } from '../../src/PageMedia'
import { writeLocal } from '../../src/storage'

const source = 'listva-file:lease-fixture'
const bytes=Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZsAAAAASUVORK5CYII='),v=>v.charCodeAt(0))
await writeLocal('attachments','lease-fixture',new Blob([bytes],{type:'image/png'}))
function Fixture(){
  const [first,setFirst]=useState(true), [second,setSecond]=useState(true)
  return <main><button id="first" onClick={()=>setFirst(v=>!v)}>Toggle first</button><button id="second" onClick={()=>setSecond(v=>!v)}>Toggle second</button>
    {first&&<ImageAsset source={source} className="first" scope="local"/>}
    {second&&<ImageAsset source={source} className="second" scope="local"/>}
  </main>
}
createRoot(document.getElementById('root')!).render(<Fixture/>)
