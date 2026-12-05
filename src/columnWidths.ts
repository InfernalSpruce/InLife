import type { NoteBlock } from './editorSchema'

function validWeight(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= .01 && value <= 20
}

export function columnWeights(stored: string | undefined, ids: (string | undefined)[]) {
  let parsed: unknown
  try { parsed = stored ? JSON.parse(stored) : undefined } catch { }
  const weights = parsed && typeof parsed === 'object' ? parsed as Record<string, unknown> : undefined
  return ids.map((id, index) => {
    const key = Array.isArray(parsed) ? index : id
    const weight = key === undefined || !weights || !Object.hasOwn(weights, key) ? undefined : weights[key]
    return validWeight(weight) ? weight : 1
  })
}

export function bindWidths(stored: string | undefined, ids: string[]) {
  const weights = columnWeights(stored, ids)
  return JSON.stringify(Object.fromEntries(ids.map((id, index) => [id, weights[index]])))
}

export function portableColumnProps(block: NoteBlock) {
  if (block.type !== 'listvaColumns' || !block.props?.widths) return block.props
  const widths = columnWeights(block.props.widths, (block.children ?? []).map(child => child.id))
  return { ...block.props, widths: widths.every(weight => weight === 1) ? '' : JSON.stringify(widths) }
}
