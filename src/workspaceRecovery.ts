import type { CachedWorkspace, Workspace } from './model'
import { mergeWorkspace } from './workspaceMerge.ts'
import { sameJson } from './workspacePatch.ts'

export type RecoveryCopy = { at: string; data: Workspace }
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
  if (history?.length && sameJson(history[history.length - 1].data, copy.data)) return history
  return [...(history ?? []), copy]
}
