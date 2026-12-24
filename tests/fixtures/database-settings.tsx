import { useState } from 'react'
import { createRoot } from 'react-dom/client'
import { DatabaseTable } from '../../src/DatabaseTable'
import { DEFAULT_TABLE_VIEW, type Database } from '../../src/model'
import '@fontsource-variable/inter'
import '@blocknote/mantine/style.css'
import '../../src/styles.css'
import '../../src/mobile.css'
const noop = () => {}
function Fixture() {
  const [database, setDatabase] = useState<Database>({ id:'db', name:'Synthetic table', fields:[{id:'field',name:'Sample field',kind:'text'}],rows:[], views:[{...DEFAULT_TABLE_VIEW,id:'view',name:'Sample view'},{...DEFAULT_TABLE_VIEW,id:'other',name:'Other'}] })
  return <main className="app-shell" style={{display:'block',padding:40}}>
    <div className="notes-editor bn-container"><div className="bn-editor">Sample text</div></div>
    <DatabaseTable database={database} databases={[database]} pages={new Map()} scope="local" viewId="view" selectView={noop} openPage={noop} rename={noop}
      updateViews={update=>setDatabase(old=>({...old,views:update(old.views)}))} copyView={noop}
      addRow={()=>''} renameRow={noop} updateTitleIcon={icon=>setDatabase(old=>({...old,titleIcon:icon}))}
      updateTitleName={noop} addField={()=>''} recordAction={noop} trashRecords={noop} duplicateRecords={noop} deleteField={noop}
      optionActions={{} as any} removeOption={noop} updateField={(id,update)=>setDatabase(old=>({...old,fields:old.fields.map(f=>f.id===id?update(f):f)}))}
      updateCell={noop} moveRow={noop}/>
    <output id="icons">{JSON.stringify([database.fields[0].icon,database.views?.[0].icon])}</output>
  </main>
}
createRoot(document.getElementById('root')!).render(<Fixture/>)
