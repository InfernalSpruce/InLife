import type { Workspace } from './model'
import { cloudDeadline, cloudReadTimeout, cloudWriteTimeout } from './cloudConnection'
import { workspacePatch } from './workspacePatch'
import { cloud, readCloud, readCloudHead, readLocal, saveCloud, updateLocalSpaces, type CloudWorkspace } from './storage'

export const MAIN_SPACE = 'main'
export const DEFAULT_SPACE_NAME = 'Личное пространство'
export type Space = { id: string; name: string }
type AccountDocument = Workspace & { mainRevision?: number }
const defaultSpace = { id: MAIN_SPACE, name: DEFAULT_SPACE_NAME }

export function spaceFromUrl() {
  const id = new URLSearchParams(location.search).get('space')
  return id && /^space-[a-f0-9-]{36}$/.test(id) ? id : MAIN_SPACE
}

export function spaceUrl(id: string) {
  const url = new URL(location.pathname, location.origin)
  if (id !== MAIN_SPACE) url.searchParams.set('space', id)
  return url
}

export function workspaceKey(scope: string, id: string) {
  return id === MAIN_SPACE ? scope : scope + ':' + id
}

function spaceTable() {
  if (!cloud) throw new Error('Облачное подключение недоступно.')
  return cloud.from('listva_spaces')
}

export async function listSpaces(local: boolean) {
  if (local) return await readLocal<Space[]>('workspaces', 'local:spaces') ?? [defaultSpace]
  const deadline = cloudDeadline(cloudReadTimeout)
  try {
    const { data, error } = await spaceTable().select('id,name').order('name').abortSignal(deadline.signal)
    if (error) throw error
    return [data.find(item => item.id === MAIN_SPACE) ?? defaultSpace, ...data.filter(item => item.id !== MAIN_SPACE)]
  } finally { deadline.dispose() }
}

export async function readCloudSpace(id: string, newerThan?: number, storageRevision?: number): Promise<CloudWorkspace | null> {
  if (id !== MAIN_SPACE) {
    const deadline = cloudDeadline(newerThan === undefined ? cloudReadTimeout : 10_000)
    try {
      const query = spaceTable().select('revision,document').eq('id', id).abortSignal(deadline.signal)
      if (newerThan !== undefined) query.gt('revision', newerThan)
      const { data, error } = await query.maybeSingle()
      if (deadline.signal.aborted) throw deadline.signal.reason
      if (error) throw error
      if (!data) return null
      const { pages, databases } = data.document as Workspace
      return { revision: data.revision, document: { schema: 1, pages, databases } }
    } finally { deadline.dispose() }
  }
  const remote = await readCloud(storageRevision ?? newerThan)
  if (!remote) return null
  const document: AccountDocument = remote.document
  const revision = document.mainRevision ?? remote.revision
  if (newerThan !== undefined && revision < newerThan) return null
  return { revision, storageRevision: remote.revision, document: { schema: 1, pages: document.pages, databases: document.databases } }
}

let deltaAvailable: boolean | undefined

export async function saveCloudSpace(id: string, document: Workspace, expected: number | null,
  storageRevision?: number, attempt?: { id: string; baseline?: Workspace; compareValues?: boolean }): Promise<{ revision: number; storageRevision?: number } | null> {
  const revision = (expected ?? 0) + 1
  const main = id === MAIN_SPACE
  if (!main && expected === null) return null
  if (main && expected !== null && storageRevision === undefined) {
    const head = await readCloudHead()
    if (!head || (head.main_revision ?? head.revision) !== expected) return null
    storageRevision = head.revision
  }

  const next = main ? { ...document, mainRevision: revision } : document
  if (cloud && attempt && deltaAvailable !== false) {
    const delta = expected !== null && attempt.baseline ? workspacePatch(attempt.baseline, document, attempt.compareValues) : undefined
    const changes = delta && main ? { ...delta, mainRevision: revision } : delta
    const deadline = cloudDeadline(cloudWriteTimeout)
    try {
      const { data, error } = await cloud.rpc('save_inlife_workspace_v2', {
        target_space: id, expected_revision: main ? storageRevision ?? null : expected, mutation_id: attempt.id,
        replacement: changes ? null : next, changes: changes ?? null,
      }).abortSignal(deadline.signal)
      if (deadline.signal.aborted) throw deadline.signal.reason
      if (!error) {
        deltaAvailable = true
        return data === null ? null : main ? { revision, storageRevision: data as number } : { revision: data as number }
      }
      if (error.code !== 'PGRST202' && error.code !== '42883') throw error
      deltaAvailable = false
    } finally { deadline.dispose() }
  }

  if (main) {
    const saved = await saveCloud(next, storageRevision ?? null)
    return saved === null ? null : { revision, storageRevision: saved }
  }
  const deadline = cloudDeadline(cloudWriteTimeout)
  try {
    const { data, error } = await spaceTable().update({ document, revision }).eq('id', id).eq('revision', expected)
      .select('revision').abortSignal(deadline.signal).maybeSingle()
    if (deadline.signal.aborted) throw deadline.signal.reason
    if (error) throw error
    return data ? { revision: data.revision as number } : null
  } finally { deadline.dispose() }
}

export async function createSpace(local: boolean, name: string, copy?: { ownerId: string; workspace: Workspace }, importId?: string) {
  const space = { id: importId ?? 'space-' + crypto.randomUUID(), name }
  if (local) {
    const created = await updateLocalSpaces(defaultSpace, spaces => [...spaces, space], {
      id: space.id, document: copy?.workspace ?? { schema: 1, pages: [], databases: [] },
    })
    return { ...space, created }
  }

  const deadline = cloudDeadline(cloudWriteTimeout)
  try {
    if (importId && copy) {
      const { data, error } = await spaceTable().upsert({ ...space, owner_id: copy.ownerId, document: copy.workspace },
        { onConflict: 'owner_id,id', ignoreDuplicates: true }).select('id').abortSignal(deadline.signal).maybeSingle()
      if (deadline.signal.aborted) throw deadline.signal.reason
      if (error) throw error
      return { ...space, created: data !== null }
    }

    const record = copy ? { ...space, owner_id: copy.ownerId, document: copy.workspace } : space
    const { error } = await spaceTable().insert(record).abortSignal(deadline.signal)
    if (deadline.signal.aborted) throw deadline.signal.reason
    if (error) throw error
    return { ...space, created: true }
  } finally { deadline.dispose() }
}

export async function renameSpace(local: boolean, scope: string, id: string, name: string) {
  if (local) {
    await updateLocalSpaces(defaultSpace, spaces => spaces.map(space => space.id === id ? { ...space, name } : space))
    return
  }
  if (id === MAIN_SPACE) {
    const { error } = await spaceTable().upsert({ owner_id: scope, id, name }, { onConflict: 'owner_id,id', defaultToNull: false })
    if (error) throw error
  } else {
    const { data, error } = await spaceTable().update({ name }).eq('id', id).select('id').maybeSingle()
    if (error) throw error
    if (!data) throw new Error('Пространство недоступно.')
  }
}
