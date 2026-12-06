import type { Workspace } from './model'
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
  const { data, error } = await spaceTable().select('id,name').order('name')
  if (error) throw error
  return [data.find(item => item.id === MAIN_SPACE) ?? defaultSpace, ...data.filter(item => item.id !== MAIN_SPACE)]
}

export async function readCloudSpace(id: string, newerThan?: number, storageRevision?: number): Promise<CloudWorkspace | null> {
  if (id !== MAIN_SPACE) {
    const query = spaceTable().select('revision,document').eq('id', id).abortSignal(AbortSignal.timeout(10_000))
    if (newerThan !== undefined) query.gt('revision', newerThan)
    const { data, error } = await query.maybeSingle()
    if (error) throw error
    return data as CloudWorkspace | null
  }
  const remote = await readCloud(storageRevision ?? newerThan)
  if (!remote) return null
  const document: AccountDocument = remote.document
  const revision = document.mainRevision ?? remote.revision
  if (newerThan !== undefined && revision < newerThan) return null
  return { revision, storageRevision: remote.revision, document: { schema: 1, pages: document.pages, databases: document.databases } }
}

export async function saveCloudSpace(id: string, document: Workspace, expected: number | null,
  storageRevision?: number): Promise<{ revision: number; storageRevision?: number } | null> {
  const revision = (expected ?? 0) + 1
  if (id !== MAIN_SPACE) {
    if (expected === null) return null
    const { data, error } = await spaceTable().update({ document, revision }).eq('id', id).eq('revision', expected)
      .select('revision').abortSignal(AbortSignal.timeout(12_000)).maybeSingle()
    if (error) throw error
    return data ? { revision: data.revision as number } : null
  }

  if (expected !== null && storageRevision === undefined) {
    const head = await readCloudHead()
    if (!head || (head.main_revision ?? head.revision) !== expected) return null
    storageRevision = head.revision
  }
  const next: AccountDocument = { ...document, mainRevision: revision }
  const saved = await saveCloud(next, storageRevision ?? null)
  return saved === null ? null : { revision, storageRevision: saved }
}

export async function createSpace(local: boolean, name: string, copy?: { ownerId: string; workspace: Workspace }, importId?: string) {
  const space = { id: importId ?? 'space-' + crypto.randomUUID(), name }
  if (local) {
    await updateLocalSpaces(defaultSpace, spaces => [...spaces, space], {
      id: space.id, document: copy?.workspace ?? { schema: 1, pages: [], databases: [] },
    })
  } else {
    const { error } = importId && copy
      ? await spaceTable().upsert({ ...space, owner_id: copy.ownerId, document: copy.workspace },
        { onConflict: 'owner_id,id', ignoreDuplicates: true })
      : copy
      ? await spaceTable().insert({ ...space, owner_id: copy.ownerId, document: copy.workspace })
      : await spaceTable().insert(space)
    if (error) throw error
  }
  return space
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
