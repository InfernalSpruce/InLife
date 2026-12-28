import { useState } from 'react'
import { createRoot } from 'react-dom/client'
import { BuildinImport } from '../../src/BuildinImportPanel'
import { mergeBuildinWorkspace } from '../../src/buildinImport'
import { prepareWorkspaceBlocks } from '../../src/workspaceBlocks'
import { writeLocal, readLocal } from '../../src/storage'
import { workspaceKey } from '../../src/spaces'
import { Editor } from '../../src/Editor'
import type { CachedWorkspace, Workspace } from '../../src/model'
import '@fontsource-variable/inter'
import '@blocknote/mantine/style.css'
import '../../src/styles.css'
import '../../src/mobile.css'

const root='00000000-0000-4000-8000-000000000001', child='00000000-0000-4000-8000-000000000002', db='00000000-0000-4000-8000-000000000003', row='00000000-0000-4000-8000-000000000004'
const text=(content:string,annotations:Record<string,unknown>={})=>({type:'text',text:{content},plain_text:content,annotations})
const block=(n:number,type:string,content:unknown,has_children=false)=>({object:'block',id:'00000000-0000-4000-8000-'+String(n).padStart(12,'0'),type,[type]:content,has_children})
const page=(id:string,title:string,parent?:string)=>({object:'page',id,properties:{title:{type:'title',title:[text(title)]}},parent:parent?{type:'page_id',page_id:parent}:undefined})
const list=(results:unknown[])=>({results,has_more:false})
const sourceTitle='副本 Project 中文研究笔记', childTitle='副本 研究笔记', rowTitle='副本 Sample 记录'
const database={object:'database',id:db,title:[text('中文数据库')],properties:{Name:{id:'title',type:'title',name:'Name',title:{}},Priority:{id:'priority',type:'select',name:'Priority',select:{options:[{id:'p1',name:'High',color:'red'}]}},Amount:{id:'num',name:'Amount',type:'number',number:{format:'number'}}}}
const record={...page(row,rowTitle),parent:{type:'database_id',database_id:db},properties:{Name:{id:'title',type:'title',title:[text(rowTitle)]},Priority:{id:'priority',type:'select',select:{id:'p1',name:'High'}},Amount:{id:'num',type:'number',number:1.75}}}
const webview=new EventTarget() as EventTarget & {postMessage?: (value:string)=>void}
const calls:{action:string,args:Record<string,unknown>}[]=[]
webview.postMessage=value=>{
 const {id,action,args}=JSON.parse(value.slice('inlife:buildin:'.length));calls.push({action,args})
 let data:unknown
 if(action==='connect') data={restricted:true}
 else if(action==='buildin_search') data=list([])
 else if(action==='inlife_buildin_list_roots') data=list([page(root,sourceTitle)])
 else if(action==='buildin_get_page') data=args.page_id===root?page(root,sourceTitle):args.page_id===child?page(child,childTitle,root):record
 else if(action==='buildin_list_pages') data=list(args.parent_id===root?[page(child,childTitle,root)]:[])
 else if(action==='buildin_get_database') data=database
 else if(action==='buildin_query_database') data=list([record])
 else if(action==='buildin_list_database_views') data=list([])
 else if(action==='buildin_get_block_children') {
   switch(args.block_id){
    case root:data=list([block(10,'heading_1',{rich_text:[text('Форматированный заголовок')]}),block(11,'paragraph',{rich_text:[text('中文内容 副本 ',{bold:true}),{type:'mention',mention:{type:'page',page:{id:child}},plain_text:childTitle}]}),block(12,'to_do',{rich_text:[text('Готово')],checked:true}),block(13,'toggle',{rich_text:[text('Дети')],children:[block(14,'paragraph',{rich_text:[text('Вложенный абзац')]})]}),{object:'block',id:child,type:'child_page',child_page:{title:childTitle}},block(15,'child_database',{database_id:db,title:'中文数据库',is_inline:true}),block(16,'table',{table_width:2,has_column_header:true},true)]);break
    case child:data=list([block(17,'paragraph',{rich_text:[text('Внутренняя страница')]})]);break
    case row:data=list([block(18,'paragraph',{rich_text:[text('Текст записи')]})]);break
    case '00000000-0000-4000-8000-000000000016':data=list([block(19,'table_row',{cells:[[text('Ячейка')],[text('第二列')]]})]);break
    default:data=list([])
   }
 }else throw new Error('Unexpected Buildin action '+action)
 queueMicrotask(()=>webview.dispatchEvent(new MessageEvent('message',{data:{id,data}})))
}
Object.assign(window,{inlifePortableUpdates:true,chrome:{webview},buildinFixtureCalls:calls})
const scope='local',spaceId='main',key=workspaceKey(scope,spaceId)
const empty:Workspace={schema:1,pages:[],databases:[]}
function Fixture(){
 const [open,setOpen]=useState(true),[workspace,setWorkspace]=useState(empty)
 const imported=workspace.pages.find(p=>p.title===sourceTitle)
 return <main className="app-shell" style={{display:'block',padding:24}}><button id="open-import" onClick={()=>setOpen(true)}>Импорт</button>
 <BuildinImport scope={scope} spaceId={spaceId} ready={true} open={open} onOpenChange={setOpen} onBusyChange={()=>{}} merge={async(archives,repairDates)=>{
   const current=await readLocal<CachedWorkspace>('workspaces',key);const next=prepareWorkspaceBlocks(archives.reduce((base,archive)=>mergeBuildinWorkspace(base,archive,repairDates),current?.data??empty))
   await writeLocal('workspaces',key,{data:next,revision:null,dirty:false});setWorkspace(next);return 'saved'
 }}/><output id="imported">{JSON.stringify(workspace)}</output>{imported&&<Editor page={imported} scope="local" theme="light" onChange={()=>{}} onError={console.error} />}</main>
}
writeLocal('workspaces',key,{data:empty,revision:null,dirty:false}).then(()=>createRoot(document.getElementById('root')!).render(<Fixture/>))
