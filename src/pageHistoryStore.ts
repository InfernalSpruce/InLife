import { readLocal, updateWorkspaceValue } from './storage'
import { addPageHistory, hasPageHistoryEdit, pageHistoryAgeMs, pageHistorySnapshot, type PageHistoryKind, type PageHistoryBlockSchema, type PageHistoryTimeline } from './pageHistory'
import type { Page } from './model'

const historyKey = (workspaceKey: string, pageId: string) => 'page-history:v1:' + JSON.stringify([workspaceKey, pageId])

export async function readPageHistory(workspaceKey: string, pageId: string) {
  const entries = (await readLocal<PageHistoryTimeline>('workspaces', historyKey(workspaceKey, pageId)))?.entries ?? []
  return entries.filter(entry => entry.at >= Date.now() - pageHistoryAgeMs)
}

export async function recordPageHistory(workspaceKey: string, before: Page, after?: Page, kind: PageHistoryKind = 'edit', at = Date.now(), schema?: PageHistoryBlockSchema) {
  if (after && !hasPageHistoryEdit(before, after, schema)) return
  const entry = { id: crypto.randomUUID(), at, snapshot: structuredClone(pageHistorySnapshot(before)) }
  await updateWorkspaceValue<PageHistoryTimeline>(historyKey(workspaceKey, before.id), history => addPageHistory(history, entry, kind))
}
