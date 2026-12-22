import { cloud } from './storage'
import { cloudDeadline, cloudReadTimeout } from './cloudConnection'
import type { Workspace } from './model'
import { defaultPresentation, publishedDocument, SHARE_VISIBILITY_VERSION, type Presentation } from './sharedDocument'
import { readCompatibleShare } from './shareCompatibility'

type PublicationRow = { token: string; page_id: string; include_children: boolean; selected_children?: string[] | null;
  presentation?: Partial<Presentation>; revision?: number; sync_id?: string; visibility_version?: number }

export async function refreshPublications(space: string, workspace: Workspace, revision: number) {
  if (!cloud) return
  const legacyColumns = 'token,page_id,include_children,presentation:document->presentation,revision:document->revision,sync_id:document->>syncId,visibility_version:document->visibilityVersion'
  let columns = legacyColumns + ',selected_children'
  const table = cloud.from('inlife_page_shares')
  const listing = cloudDeadline(cloudReadTimeout)
  const read = () => table.select(columns).eq('space_id', space).abortSignal(listing.signal)
  const { result: { data, error } } = await readCompatibleShare(read, () => { columns = legacyColumns; return read() }).finally(listing.dispose)
  if (error) throw error
  const shares = data as unknown as PublicationRow[]
  const outdated = shares.filter(share => Number(share.revision ?? 0) <= revision &&
    (Number(share.revision ?? 0) !== revision || Number(share.visibility_version) !== SHARE_VISIBILITY_VERSION))
  let firstFailure: PromiseRejectedResult | undefined
  for (let offset = 0; offset < outdated.length; offset += 2) {
    const deadline = cloudDeadline(cloudReadTimeout)
    try {
      const results = await Promise.allSettled(outdated.slice(offset, offset + 2).map(share => updateShare(share, deadline.signal)))
      firstFailure ??= results.find(result => result.status === 'rejected')
    } finally { deadline.dispose() }
  }

  if (firstFailure) throw firstFailure.reason

  async function updateShare(share: typeof shares[number], signal: AbortSignal) {
    let current = share
    for (let attempt = 0; attempt < 3; attempt++) {
      const published = Number(current.revision ?? 0)
      if (published > revision || (published === revision && Number(current.visibility_version) === SHARE_VISIBILITY_VERSION)) return
      const document = publishedDocument(workspace, current.page_id, current.include_children,
        { ...defaultPresentation, ...current.presentation as Partial<Presentation> }, revision, current.selected_children)
      const write = table.update({ document }).eq('token', current.token)
      const result = await (current.sync_id ? write.eq('document->>syncId', current.sync_id) : write.is('document->>syncId', null))
        .select('token').abortSignal(signal).maybeSingle()
      if (result.error) throw result.error
      if (result.data) return
      const latest = await table.select(columns)
        .eq('token', current.token).abortSignal(signal).maybeSingle()
      if (latest.error) throw latest.error
      if (!latest.data) return
      current = latest.data as unknown as PublicationRow
    }
    throw new Error('Публикация изменилась во время синхронизации.')
  }
}
