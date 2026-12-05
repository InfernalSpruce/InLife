import { useMemo } from 'react'
import katex from 'katex'
import 'katex/dist/katex.min.css'

export default function FormulaPreview({ source }: { source: string }) {
  const html = useMemo(() => katex.renderToString(source, {
    displayMode: true, trust: false, throwOnError: false, maxExpand: 500, maxSize: 20,
  }), [source])
  return <span dangerouslySetInnerHTML={{ __html: html }} />
}
