import type { Workspace } from './model'
import { sameJson } from './workspacePatch.ts'

export const cleanPollMs = 15_000
export const editDebounceMs = 800
export const maxEditWaitMs = 2_500
export const minCheckGapMs = 2_000
export const backgroundPollMs = 90_000

export function syncBackoff(failures: number) {
  return Math.min(60_000, 4_000 * 2 ** (failures - 1))
}

export function nextSyncAt(now: number, dirtySince: number | undefined, lastEditAt: number,
  lastStartAt: number, retryAt: number, focus = false, hidden = false, flush = false) {
  const due = dirtySince === undefined
    ? lastStartAt + (focus ? minCheckGapMs : hidden ? backgroundPollMs : cleanPollMs)
    : flush ? now : Math.min(lastEditAt + editDebounceMs, dirtySince + maxEditWaitMs)
  return Math.max(now, due, retryAt)
}

export function afterRejectedSyncWrite(
  attempted: { revision: number | null; storageRevision?: number; data?: Workspace },
  remote: { revision: number; storageRevision?: number; document?: Workspace }, main: boolean,
): 'retry' | 'refresh-storage' | 'merge' | 'confirm' {
  const tried = attempted.revision ?? 0
  if (remote.revision === tried + 1 && attempted.data && remote.document && sameJson(attempted.data, remote.document)) return 'confirm'
  if (remote.revision > tried) return 'merge'
  if (remote.revision === tried && main && remote.storageRevision !== undefined &&
      (attempted.storageRevision === undefined || remote.storageRevision > attempted.storageRevision)) return 'refresh-storage'
  return 'retry'
}
