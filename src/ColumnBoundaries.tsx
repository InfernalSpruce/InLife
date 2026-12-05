import { useId, useLayoutEffect, useRef, useState } from 'react'
import { Columns3, List } from 'lucide-react'
import { columnWeights } from './columnWidths'
import { ResizeGrip } from './ResizeGrip'
import { useAnchoredPopover } from './useAnchoredPopover'

const gap = 16
const columnMinimum = 60

export function ColumnBoundaries({ ids, stored, resize, unwrap }: {
  ids: string[]; stored: string; resize?: (weights: string) => void; unwrap?: () => void
}) {
  const marker = useRef<HTMLDivElement>(null)
  const menuId = useId()
  const menuButton = useRef<HTMLButtonElement>(null)
  const menu = useRef<HTMLDivElement>(null)
  useAnchoredPopover(menuButton, menu, 'end', true)
  const [width, setWidth] = useState(0)
  const [draft, setDraft] = useState<number[]>()
  const weights = draft?.length === ids.length ? draft : columnWeights(stored, ids)
  const total = weights.reduce((sum, weight) => sum + weight, 0)
  const room = width - gap * (ids.length - 1)
  const tracks = weights.map(weight => `minmax(0,${weight}fr)`).join(' ')
  useLayoutEffect(() => {
    const wrapper = marker.current?.closest<HTMLElement>('.bn-block')
    const row = wrapper?.querySelector<HTMLElement>(':scope > .bn-block-group')
    if (!row) return
    const measure = () => {
      const current = row.clientWidth
      setWidth(current)
      wrapper?.toggleAttribute('data-columns-stacked', current < ids.length * 94 + gap * (ids.length - 1))
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(row)
    return () => { observer.disconnect(); wrapper?.removeAttribute('data-columns-stacked') }
  }, [ids.length])
  useLayoutEffect(() => {
    const wrapper = marker.current?.closest<HTMLElement>('.bn-block')
    if (!wrapper) return
    wrapper.style.setProperty('--inlife-column-tracks', tracks)
    return () => { wrapper.style.removeProperty('--inlife-column-tracks') }
  }, [tracks])

  function pair(index: number, size: number) {
    const next = [...weights]
    const joined = weights[index] + weights[index + 1]
    next[index] = Math.max(.01, Math.min(joined - .01, size / room * total))
    next[index + 1] = joined - next[index]
    return next
  }

  function commit(next: number[]) {
    setDraft(undefined)
    resize?.(JSON.stringify(Object.fromEntries(ids.map((id, i) => [id, next[i]]))))
  }

  function run(action: () => void) {
    menu.current?.hidePopover()
    action()
  }

  return <div ref={marker} className="column-boundaries" data-export-control contentEditable={false}>
    {resize && ids.slice(0, -1).map((id, index) => {
      const current = weights[index] / total * room
      const combined = current + weights[index + 1] / total * room
      const min = Math.max(12, Math.min(columnMinimum, Math.floor(combined * .3)))
      if (combined < min * 2 + 1) return null
      const before = weights.slice(0, index + 1).reduce((sum, weight) => sum + weight, 0) / total
      return <div className="column-boundary-position" key={id}
        style={{ left: `calc(${before * 100}% + ${(index + .5 - before * (ids.length - 1)) * gap}px)` }}>
        <ResizeGrip className="column-boundary-grip" label={'Граница колонок ' + (index + 1) + ' и ' + (index + 2)}
          size={current} min={min} max={Math.max(min, Math.floor(combined - min))}
          onResize={size => setDraft(pair(index, size))}
          onCommit={size => commit(pair(index, size))}
          onReset={() => {
            const next = [...weights]
            next[index] = next[index + 1] = (weights[index] + weights[index + 1]) / 2
            commit(next)
          }}/>
      </div>
    })}
    {resize && ids.length > 1 && <div className="column-actions">
      <button ref={menuButton} type="button" className="icon-button column-actions-trigger"
        aria-label="Действия с колонками" title="Действия с колонками" popoverTarget={menuId}><Columns3 size={15}/></button>
      <div ref={menu} id={menuId} className="popup column-actions-menu" popover="auto" role="dialog" aria-label="Действия с колонками">
        <button type="button" className="view-menu-item" disabled={weights.every(weight => weight === weights[0])}
          onClick={() => run(() => resize(''))}><Columns3 size={15}/> Выровнять ширину</button>
        {unwrap && <button type="button" className="view-menu-item" onClick={() => run(unwrap)}><List size={15}/> Развернуть в блоки</button>}
      </div>
    </div>}
  </div>
}
