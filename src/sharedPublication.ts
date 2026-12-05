import { cloud } from './storage'
import type { Workspace } from './model'
import { defaultPresentation, publishedDocument, SHARE_VISIBILITY_VERSION, type Presentation } from './sharedDocument'

export async function refreshPublications(space: string, workspace: Workspace, revision: number) {
  if (!cloud) return
  const signal = AbortSignal.timeout(8_000)
  const columns = 'token,page_id,include_children,presentation:document->presentation,revision:document->revision,sync_id:document->>syncId,visibility_version:document->visibilityVersion'
  const { data: shares, error } = await cloud.from('inlife_page_shares')
    .select(columns)
    .eq('space_id', space).abortSignal(signal)
  if (error) throw error
  const table = cloud.from('inlife_page_shares')
  await Promise.all(shares.map(async share => {
    let current = share
    for (let attempt = 0; attempt < 3; attempt++) {
      const published = Number(current.revision ?? 0)
      if (published > revision || (published === revision && Number(current.visibility_version) === SHARE_VISIBILITY_VERSION)) return
      const document = publishedDocument(workspace, current.page_id, current.include_children,
        { ...defaultPresentation, ...current.presentation as Partial<Presentation> }, revision)
      const write = table.update({ document }).eq('token', current.token)
      const result = await (current.sync_id ? write.eq('document->>syncId', current.sync_id) : write.is('document->>syncId', null))
        .select('token').abortSignal(signal).maybeSingle()
      if (result.error) throw result.error
      if (result.data) return
      const latest = await table.select(columns)
        .eq('token', current.token).abortSignal(signal).maybeSingle()
      if (latest.error) throw latest.error
      if (!latest.data) return
      current = latest.data
    }
    throw new Error('Публикация изменилась во время синхронизации.')
  }))
}
