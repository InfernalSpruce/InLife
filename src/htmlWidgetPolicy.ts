export const MAX_HTML_WIDGET_LENGTH = 200_000
export const HTML_WIDGET_DEFAULT_HEIGHT = 320
export const htmlWidgetWidth = (width: number) => Number.isFinite(width) && width > 0 ?
  Math.round(Math.max(120, Math.min(1600, width))) : 0
export const htmlWidgetHeight = (height: number) => Number.isFinite(height) ?
  Math.round(Math.max(120, Math.min(1200, height))) : HTML_WIDGET_DEFAULT_HEIGHT
export const HTML_WIDGET_PRIVATE = 'Интерактивный HTML-виджет доступен только в личном пространстве.'
export const HTML_WIDGET_EXPORT = 'Интерактивный HTML-виджет (отображается в InLife).'

export function canRunHtmlWidget(html: unknown): html is string {
  return typeof html === 'string' && html.length <= MAX_HTML_WIDGET_LENGTH && !!html.trim()
}
