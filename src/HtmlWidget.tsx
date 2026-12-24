import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { PanelsTopLeft, Play, Square, X } from 'lucide-react'
import { DismissibleDialog } from './DismissibleDialog'
import { ResizeGrip } from './ResizeGrip'
import { canRunHtmlWidget, htmlWidgetHeight, htmlWidgetWidth, HTML_WIDGET_PRIVATE, MAX_HTML_WIDGET_LENGTH } from './htmlWidgetPolicy'
import './htmlWidget.css'

type Widget = { html: string; height: number; width?: number }

function SourceDialog({ value, close, save }: { value: Widget; close: () => void; save: (value: Widget) => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [html, setHtml] = useState(value.html)
  const [height, setHeight] = useState(String(htmlWidgetHeight(value.height)))
  useLayoutEffect(() => { dialog.current?.showModal() }, [])
  return <DismissibleDialog ref={dialog} className="cloud-dialog html-widget-dialog" aria-label="HTML-виджет"
    onCancel={event => { event.preventDefault(); close() }} onClose={close}>
    <div className="dialog-top">
      <h2>HTML-виджет</h2><button type="button" className="icon-button" aria-label="Закрыть" onClick={close}><X size={18}/></button>
    </div>
    <form onSubmit={event => {
      event.preventDefault()
      if (canRunHtmlWidget(html)) save({ html, height: htmlWidgetHeight(Number(height)) })
    }}>
      <label>HTML, CSS и JavaScript
        <textarea autoFocus required rows={10} value={html} spellCheck={false} maxLength={MAX_HTML_WIDGET_LENGTH}
          placeholder="<button onclick=&quot;this.textContent='Готово!'&quot;>Нажми</button>"
          onChange={event => setHtml(event.target.value)} />
      </label>
      <label>Высота виджета, px<input type="number" min={120} max={1200} required value={height}
        onChange={event => setHeight(event.target.value)}/></label>
      <p className="html-widget-hint">Внешние скрипты, сетевые запросы и внешние ресурсы заблокированы. Вставляйте только код, которому доверяете.</p>
      <div className="media-source-actions">
        <button type="button" className="button ghost small" onClick={close}>Отмена</button>
        <button type="submit" className="button primary small" disabled={!canRunHtmlWidget(html)}>Сохранить и запустить</button>
      </div>
    </form>
  </DismissibleDialog>
}

export function HtmlWidget({ value, publicView, readOnly, update }: {
  value: Widget; publicView?: boolean; readOnly?: boolean; update: (value: Partial<Widget>) => void
}) {
  const [editing, setEditing] = useState(false)
  const [runningCode, setRunningCode] = useState<string>()
  const surface = useRef<HTMLDivElement>(null)
  const [measured, setMeasured] = useState({ width: 0, available: 1600 })
  const [dragWidth, setDragWidth] = useState<number>()
  const [dragHeight, setDragHeight] = useState<number>()
  useEffect(() => {
    const node = surface.current
    if (!node || readOnly) return
    const observe = () => setMeasured({ width: Math.round(node.getBoundingClientRect().width),
      available: Math.max(1, Math.min(1600, Math.round(node.parentElement?.clientWidth || 1600))) })
    const observer = new ResizeObserver(observe)
    observer.observe(node)
    if (node.parentElement) observer.observe(node.parentElement)
    observe()
    return () => observer.disconnect()
  }, [readOnly, publicView])
  const width = htmlWidgetWidth(value.width ?? 0)
  const height = htmlWidgetHeight(value.height)
  const html = typeof value.html === 'string' ? value.html : ''
  const valid = canRunHtmlWidget(html)
  useEffect(() => { setRunningCode(current => current === html ? current : undefined) }, [html])
  // Synchronization or import must never silently execute a changed source.
  const running = valid && runningCode === html
  if (publicView) return <p>{HTML_WIDGET_PRIVATE}</p>
  return <div ref={surface} className="html-widget" data-resizing={dragWidth !== undefined || dragHeight !== undefined}
    style={{ width: dragWidth ?? (width || undefined) }} contentEditable={false}>
    <div className="html-widget-toolbar">
      <span><PanelsTopLeft size={16} aria-hidden="true"/> HTML-виджет</span>
      <div data-export-control>
        {valid && <button type="button" className="button ghost small" onClick={() => setRunningCode(running ? undefined : html)}>
          {running ? <Square size={14}/> : <Play size={14}/>} {running ? 'Остановить' : 'Запустить'}
        </button>}
        {!readOnly && <button type="button" className="button ghost small" onClick={() => setEditing(true)}>
          {html ? 'Изменить код' : 'Вставить HTML'}
        </button>}
      </div>
    </div>
    {running ? <iframe key={html} className="html-widget-preview" src="/html-widget-frame.html" title="HTML-виджет"
      style={{ height: dragHeight ?? height }} sandbox="allow-scripts" referrerPolicy="no-referrer"
      onLoad={event => event.currentTarget.contentWindow?.postMessage({ type: 'inlife:html-widget', html }, '*')}/>
      : <p className="html-widget-hint">{html && !valid ? 'Код слишком большой или пустой. Измените его.' :
        html ? 'Запустите виджет, чтобы взаимодействовать с ним.' : 'Вставьте HTML-код виджета.'}</p>}
    {running && !readOnly && <>
      <ResizeGrip className="html-widget-width-grip" label="Ширина HTML-виджета" size={dragWidth ?? (measured.width || width || 640)}
        min={Math.min(120, measured.available)} max={measured.available} onResize={setDragWidth}
        onCommit={next => { update({ width: htmlWidgetWidth(next) }); setDragWidth(undefined) }}
        onReset={() => update({ width: 0 })} resetHint="Двойной щелчок – автоматическая ширина"/>
      <ResizeGrip className="html-widget-height-grip" axis="y" label="Высота HTML-виджета" size={dragHeight ?? height}
        min={120} max={1200} onResize={setDragHeight}
        onCommit={next => { update({ height: htmlWidgetHeight(next) }); setDragHeight(undefined) }}/>
    </>}
    {editing && !readOnly && <SourceDialog value={{ html, height: value.height }} close={() => setEditing(false)}
      save={next => { update(next); setRunningCode(next.html); setEditing(false) }}/>}
  </div>
}
