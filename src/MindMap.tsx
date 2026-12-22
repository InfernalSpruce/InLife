import { useEffect, useRef, useState, type RefCallback } from 'react'
import { ArrowDown, ArrowUp, ChevronDown, ChevronRight, GitFork, ListTree, Minus, Plus, Trash2 } from 'lucide-react'
import type { EditorBlock, NoteEditor } from './useBlockRange'
import { ResizeGrip } from './ResizeGrip'
import { amendMindMapText, mindMapText } from './mindMapText'

function nodeText(block: EditorBlock) {
  if (!Array.isArray(block.content)) return ''
  return block.content.map(part => 'text' in part ? part.text
    : 'content' in part && Array.isArray(part.content) ? part.content.map(text => text.text).join('') : '').join('')
}

export function MindMap({ block, editor, contentRef, readOnly }: {
  block: EditorBlock; editor: NoteEditor; contentRef: RefCallback<HTMLElement>; readOnly: boolean
}) {
  const [tree, setTree] = useState(block)
  const [active, setActive] = useState(block.id)
  const [outline, setOutline] = useState(false)
  const [folded, setFolded] = useState<Set<string>>(new Set())
  const [scale, setScale] = useState(1)
  const [draftHeight, setDraftHeight] = useState<number>()
  const mapHeight = Math.max(160, Math.min(1200, draftHeight ?? (block.type === 'listvaMindMap' ? block.props.height : 300)))
  const viewport = useRef<HTMLDivElement>(null)
  const pan = useRef<{ id: number; x: number; y: number; left: number; top: number }>(null)
  const focusNode = useRef<string>(null)
  useEffect(() => {
    const refresh = () => {
      const current = editor.getBlock(block.id)
      if (current) setTree(current)
    }
    refresh()
    return editor.onChange(refresh)
  }, [block.id, editor])
  useEffect(() => {
    if (!focusNode.current) return
    const input = viewport.current?.querySelector<HTMLTextAreaElement>('[data-mind-node="' + CSS.escape(focusNode.current) + '"] textarea')
    if (input) { focusNode.current = null; input.focus() }
  }, [tree, active])

  const current = editor.getBlock(active) ?? tree
  const parent = current.id === tree.id ? undefined : editor.getParentBlock(current)
  const index = parent?.children.findIndex(item => item.id === current.id) ?? -1
  function add(owner: EditorBlock, beside = false) {
    let node: EditorBlock | undefined
    editor.transact(() => {
      if (beside) [node] = editor.insertBlocks([{ type: 'paragraph' }], owner, 'after')
      else {
        const next = editor.updateBlock(owner, { children: [...owner.children, { type: 'paragraph' }] })
        node = next.children.at(-1)
      }
    })
    if (!node) return
    focusNode.current = node.id
    setActive(node.id)
    if (!beside) setFolded(previous => { const next = new Set(previous); next.delete(owner.id); return next })
  }
  function reorder(direction: number) {
    if (!parent || index < 0 || !parent.children[index + direction]) return
    const children = [...parent.children]
    children.splice(index + direction, 0, ...children.splice(index, 1))
    editor.updateBlock(parent, { children })
  }
  function remove() {
    if (!parent) return
    editor.removeBlocks([current])
    setActive(parent.id)
  }
  const zoom = (amount: number) => setScale(value => Math.min(1.5, Math.max(.55, value + amount)))

  function render(node: EditorBlock, depth = 0, tone = 0) {
    const collapsed = folded.has(node.id)
    const label = depth ? 'Название ветви' : 'Название интеллект-карты'
    const content = Array.isArray(node.content) ? node.content : undefined
    const text = content ? mindMapText(content) : ''
    return <li className="mind-branch" key={node.id} data-tone={depth === 1 ? tone : undefined}>
      <div className="mind-node" data-mind-node={node.id} data-root={depth === 0} data-active={active === node.id}>
        {readOnly || !content ? <span>{text || (depth ? 'Ветвь' : 'Главная тема')}</span>
          : <textarea key={node.id} aria-label={label} rows={1} value={text}
            placeholder={depth ? 'Название ветви' : 'Главная тема'} onFocus={() => setActive(node.id)}
            onChange={event => editor.updateBlock(node.id, { content: amendMindMapText(content, event.currentTarget.value) })}
            onKeyDown={event => {
              if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
                event.preventDefault()
                if (event.altKey) add(node)
                else if (node.id !== tree.id && (event.ctrlKey || event.metaKey)) add(node, true)
                else event.currentTarget.blur()
              }
            }}/>}
        {!!node.children.length && <button className="icon-button mind-fold" type="button" aria-expanded={!collapsed}
          aria-label={(collapsed ? 'Развернуть ветвь' : 'Свернуть ветвь') + (text ? ' «' + text + '»' : '')}
          onClick={() => setFolded(previous => {
            const next = new Set(previous)
            if (next.has(node.id)) next.delete(node.id)
            else next.add(node.id)
            return next
          })}>{collapsed ? <ChevronRight size={14}/> : <ChevronDown size={14}/>}</button>}
      </div>
      {!collapsed && !!node.children.length && <ul>{node.children.map((child, index) => render(child, depth + 1, index % 4))}</ul>}
    </li>
  }

  return <section className="mind-map-widget" data-map-mode={outline ? 'outline' : 'visual'} aria-label="Интеллект-карта">
    <div className="mind-toolbar" contentEditable={false}>
      <button className="button ghost small" aria-pressed={outline} type="button" onClick={() => setOutline(value => !value)}>
        {outline ? <GitFork size={16}/> : <ListTree size={16}/>} {outline ? 'Карта' : 'Список'}
      </button>
      {!outline && <>
        {!readOnly && <div className="mind-branch-tools" role="group" aria-label="Действия с ветвью">
          <button className="button ghost small" type="button" onClick={() => add(current)}><Plus size={16}/> Ветвь</button>
          <button className="icon-button" type="button" aria-label="Поднять ветвь" disabled={index < 1} onClick={() => reorder(-1)}><ArrowUp size={15}/></button>
          <button className="icon-button" type="button" aria-label="Опустить ветвь" disabled={!parent || index >= parent.children.length - 1} onClick={() => reorder(1)}><ArrowDown size={15}/></button>
          <button className="icon-button" type="button" aria-label="Удалить ветвь" disabled={!parent} onClick={remove}><Trash2 size={15}/></button>
        </div>}
        <div className="mind-zoom" role="group" aria-label="Масштаб карты">
          <button className="icon-button" type="button" aria-label="Уменьшить масштаб" disabled={scale <= .55} onClick={() => zoom(-.15)}><Minus size={16}/></button>
          <button className="button ghost small" type="button" aria-label="Сбросить масштаб" onClick={() => setScale(1)}>{Math.round(scale * 100)}%</button>
          <button className="icon-button" type="button" aria-label="Увеличить масштаб" disabled={scale >= 1.5} onClick={() => zoom(.15)}><Plus size={16}/></button>
        </div>
      </>}
    </div>
    <div className="mind-map-root" ref={contentRef} hidden={!outline}/>
    {!outline && <div className="mind-canvas" style={{ height: mapHeight }} ref={viewport} contentEditable={false} aria-label="Ветви карты" tabIndex={0}
      onPointerDown={event => {
        if (event.pointerType !== 'mouse' || event.button !== 0 ||
          !(event.target instanceof Element) || event.target.closest('button,textarea,.mind-node')) return
        const element = event.currentTarget
        pan.current = { id: event.pointerId, x: event.clientX, y: event.clientY, left: element.scrollLeft, top: element.scrollTop }
        element.setPointerCapture(event.pointerId)
      }} onPointerMove={event => {
        const start = pan.current
        if (start?.id === event.pointerId) event.currentTarget.scrollTo(start.left + start.x - event.clientX, start.top + start.y - event.clientY)
      }} onLostPointerCapture={() => { pan.current = null }}>
      <ul className="mind-tree" style={{ zoom: scale }}>{render(tree)}</ul>
    </div>}
    {!readOnly && !outline && <ResizeGrip axis="y" className="mind-height-grip" label="Высота интеллект-карты" size={mapHeight}
      min={160} max={1200} onResize={setDraftHeight} onCommit={height => {
        setDraftHeight(undefined)
        editor.updateBlock(block.id, { type: 'listvaMindMap', props: { height } })
      }}/>}
  </section>
}
