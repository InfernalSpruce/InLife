import { useEffect, useRef, useState } from 'react'
import { isLocalScope, resolveFile } from './storage'
import { watchAttachmentPreview, type AttachmentPreview } from './attachmentPreview'

export function useAttachmentPreview(scope: string, source: string) {
  const [snapshot, setSnapshot] = useState<{ scope: string; source: string; preview: AttachmentPreview }>()
  const control = useRef<ReturnType<typeof watchAttachmentPreview>>(undefined)
  useEffect(() => {
    let releaseFile: (() => void) | undefined
    let active = true
        const watcher = watchAttachmentPreview(window, () => resolveFile(scope, source, release => {
      if (!active) { release(); return }
      releaseFile?.(); releaseFile = release
    }),
      preview => setSnapshot({ scope, source, preview }),
      !isLocalScope(scope) && /^listva-(file|chunks):/.test(source), () => navigator.onLine)
    control.current = watcher
    return () => {
      active = false
      watcher.close()
      releaseFile?.()
      if (control.current === watcher) control.current = undefined
    }
  }, [scope, source])

  const preview = snapshot?.scope === scope && snapshot.source === source ? snapshot.preview : { status: 'loading' } as const
  return { preview, onError: (url: string) => control.current?.failed(url) }
}
