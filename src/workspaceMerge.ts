import type { Workspace } from './model'
import { sameJson } from './workspacePatch.ts'

function object(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function items(value: unknown): value is { id: string }[] {
  return Array.isArray(value) && value.every(item => object(item) && typeof item.id === 'string') &&
    new Set(value.map(item => item.id)).size === value.length
}

export function mergeWorkspace(base: Workspace | undefined, local: Workspace, remote: Workspace) {
  let conflict = false

  function merge(before: unknown, device: unknown, cloud: unknown): unknown {
    if (sameJson(device, cloud) || sameJson(device, before)) return cloud
    if (sameJson(cloud, before)) return device
    if (items(before) && items(device) && items(cloud)) {
      const previous = new Map(before.map(item => [item.id, item]))
      const localItems = new Map(device.map(item => [item.id, item]))
      const remoteItems = new Map(cloud.map(item => [item.id, item]))
      return [...new Set([...remoteItems.keys(), ...localItems.keys()])].flatMap(id => {
        const result = merge(previous.get(id), localItems.get(id), remoteItems.get(id))
        return result === undefined ? [] : [result]
      })
    }
    if ((object(before) || before === undefined) && object(device) && object(cloud)) {
      return Object.fromEntries([...new Set([...Object.keys(before ?? {}), ...Object.keys(device), ...Object.keys(cloud)])]
        .flatMap(key => {
          const get = (source?: Record<string, unknown>) => source && Object.hasOwn(source, key) ? source[key] : undefined
          const result = merge(get(before), get(device), get(cloud))
          return result === undefined ? [] : [[key, result]]
        }))
    }
    conflict = true
    return cloud ?? device
  }

  if (base) return { document: merge(base, local, remote) as Workspace, conflict }

  // Older caches have no ancestor. Keep cloud entities and add device-only entities at the top level.
  const addMissing = <T extends { id: string }>(device: T[], cloud: T[]) => {
    const ids = new Set(cloud.map(item => item.id))
    return [...cloud, ...device.filter(item => !ids.has(item.id))]
  }
  return { document: { ...remote, pages: addMissing(local.pages, remote.pages), databases: addMissing(local.databases, remote.databases) }, conflict: true }
}
