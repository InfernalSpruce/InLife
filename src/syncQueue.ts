export const syncQueueEvent = 'inlife:sync-queue'
export const syncQueueKey = (scope: string) => 'inlife:sync-queue:' + scope
export const isSyncSpaceId = (id: unknown): id is string => typeof id === 'string' &&
  (id === 'main' || /^space-[a-f0-9-]{36}$/.test(id))

export function readSyncQueue(storage: Pick<Storage, 'getItem'>, scope: string) {
  try {
    const data: unknown = JSON.parse(storage.getItem(syncQueueKey(scope)) ?? '[]')
    return Array.isArray(data) ? [...new Set(data.filter(isSyncSpaceId))] : []
  } catch { return [] }
}

export function changeSyncQueue(storage: Pick<Storage, 'getItem' | 'setItem'>, scope: string, spaceId: string, dirty: boolean) {
  if (!isSyncSpaceId(spaceId)) return false
  try {
    const before = readSyncQueue(storage, scope)
    if (before.includes(spaceId) === dirty) return false
    const next = dirty ? [...before, spaceId] : before.filter(id => id !== spaceId)
    storage.setItem(syncQueueKey(scope), JSON.stringify(next))
    return true
  } catch { return false }
}

export function notifySyncQueue(scope: string, spaceId: string, dirty: boolean, durableChanged = false) {
  let changed = durableChanged
  try { changed = changeSyncQueue(localStorage, scope, spaceId, dirty) || changed }
  catch { /* A committed IndexedDB marker still needs to notify this window. */ }
  if (changed) window.dispatchEvent(new Event(syncQueueEvent))
}
