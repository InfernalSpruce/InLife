export const cleanPollMs = 15_000
export const editDebounceMs = 800
export const maxEditWaitMs = 2_500
export const minCheckGapMs = 2_000

export function syncBackoff(failures: number) {
  return Math.min(60_000, 4_000 * 2 ** (failures - 1))
}

export function nextSyncAt(now: number, dirtySince: number | undefined, lastEditAt: number,
  lastStartAt: number, retryAt: number, focus = false) {
  const due = dirtySince === undefined
    ? lastStartAt + (focus ? minCheckGapMs : cleanPollMs)
    : Math.min(lastEditAt + editDebounceMs, dirtySince + maxEditWaitMs)
  return Math.max(now, due, retryAt)
}
