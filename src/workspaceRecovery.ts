import type { CachedWorkspace, Workspace } from './model'
import { mergeWorkspace } from './workspaceMerge.ts'
import { sameJson } from './workspacePatch.ts'

export type RecoveryCopy = { at: string; data: Workspace; queued?: { id: string; base?: Workspace } }
export type LocalWriteBase = Pick<CachedWorkspace, 'data' | 'localWriteId'>

export function rebaseLocalWorkspace(base: LocalWriteBase | undefined, proposed: CachedWorkspace, stored?: CachedWorkspace) {
  if (!stored) return { snapshot: proposed, conflict: false }
  if (!base) return { snapshot: stored, conflict: false }
  if (base.localWriteId && base.localWriteId === stored.localWriteId || sameJson(base.data, stored.data)) {
    return { snapshot: proposed, conflict: false }
  }
  const { document, conflict } = mergeWorkspace(base.data, proposed.data, stored.data)
  return { snapshot: { ...proposed, data: document }, conflict }
}

export function keepRecoveryCopy(history: RecoveryCopy[] | undefined, copy: RecoveryCopy) {
  const last = history?.at(-1)
  if (history && last && sameJson(last.data, copy.data)) {
    if (!copy.queued || last.queued?.id === copy.queued.id) return history
    if (!last.queued) return [...history.slice(0, -1), { ...last, queued: copy.queued }]
  }
  return [...(history ?? []), copy]
}

export function reconcileQueuedDrafts(current: Workspace, history: RecoveryCopy[]) {
  let data = current
  const handled = new Set<string>()
  const conflicts: Workspace[] = []
  for (const draft of history) {
    if (!draft.queued || handled.has(draft.queued.id)) continue
    handled.add(draft.queued.id)
    if (sameJson(data, draft.data)) continue
    const result = mergeWorkspace(draft.queued.base, draft.data, data)
    if (result.conflict) conflicts.push(draft.data)
    if (!sameJson(data, result.document)) data = result.document
  }
  return { data, handled, conflicts }
}

export function settleQueuedDrafts(history: RecoveryCopy[] | undefined, handled: ReadonlySet<string>) {
  if (!history?.some(item => item.queued && handled.has(item.queued.id))) return history
  return history.map(item => {
    if (!item.queued || !handled.has(item.queued.id)) return item
    const { queued: _queued, ...copy } = item
    return copy
  })
}
