import type { Page, Workspace } from './model'

export async function applyDurablePageHistory(expected: Page, update: (workspace: Workspace) => Workspace, actions: {
  read: () => Workspace | undefined
  waitForHistory: () => Promise<void>
  save: (next: Workspace) => Promise<boolean>
  queueHistory: (record: () => Promise<void>) => Promise<void>
  record: (before: Page, after: Page) => Promise<void>
}) {
  const unchanged = (workspace?: Workspace) =>
    workspace?.pages.find(page => page.id === expected.id) === expected
  if (!unchanged(actions.read())) return 'obsolete' as const
  await actions.waitForHistory()
  const current = actions.read()
  if (!current || !unchanged(current)) return 'obsolete' as const
  const next = update(current)
  const restored = next.pages.find(page => page.id === expected.id)
  if (next === current || !restored) return 'obsolete' as const
  const saved = actions.save(next)
  const recorded = actions.queueHistory(() => recordAfterWorkspaceWrite(saved, () => actions.record(expected, restored)))
  if (!await saved) return 'unsaved' as const
  await recorded
  return 'changed' as const
}

export async function recordAfterWorkspaceWrite(saved: Promise<boolean>, record: () => Promise<void>) {
  if (await saved) await record()
}
