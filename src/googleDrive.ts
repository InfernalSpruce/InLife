import { driveLink, type DriveFile } from './driveLink'

type OAuthReply = { access_token?: string; expires_in?: number; error?: string }
type PickerReply = { action?: string; docs?: { id?: string; name?: string; mimeType?: string; url?: string }[] }
type Picker = { setVisible(value: boolean): void; dispose(): void }
interface PickerBuilder {
  addView(id: string): this
  setAppId(id: string): this
  setDeveloperKey(key: string): this
  setOAuthToken(token: string): this
  setOrigin(origin: string): this
  setLocale(locale: string): this
  setCallback(callback: (data: PickerReply) => void): this
  build(): Picker
}
type GoogleWindow = Window & {
  google?: {
    accounts?: { oauth2: { initTokenClient(config: {
      client_id: string; scope: string; include_granted_scopes: boolean
      callback: (reply: OAuthReply) => void; error_callback: (reply: { type?: string }) => void
    }): { requestAccessToken(config: { prompt: string }): void } } }
    picker?: { PickerBuilder: new () => PickerBuilder; ViewId: { DOCS: string }; Action: { PICKED: string; CANCEL: string } }
  }
  gapi?: { load(name: string, config: { callback: () => void; onerror: () => void; ontimeout: () => void; timeout: number }): void }
}

const googleWindow = window as GoogleWindow
const clientId = (import.meta.env.VITE_GOOGLE_DRIVE_CLIENT_ID as string | undefined)?.trim()
const project = (import.meta.env.VITE_GOOGLE_DRIVE_PROJECT_NUMBER as string | undefined)?.trim()
const apiKey = (import.meta.env.VITE_GOOGLE_DRIVE_API_KEY as string | undefined)?.trim()
export const drivePickerConfigured = !!(clientId && project && apiKey)

export function embeddedDriveBrowser() {
  return 'chrome' in window && !!(window.chrome as { webview?: unknown })?.webview
    || /;\s*wv\)/i.test(navigator.userAgent)
}

let prepared: Promise<void> | undefined
const loadError = () => new Error('Не удалось загрузить Google Диск. Попробуйте ещё раз.')
function loadScript(src: string) {
  return new Promise<void>((resolve, reject) => {
    const script = document.createElement('script')
    const finish = (error?: Error) => {
      clearTimeout(timer)
      script.onload = script.onerror = null
      if (error) { script.remove(); reject(error) } else resolve()
    }
    const timer = window.setTimeout(() => finish(loadError()), 12_000)
    script.async = true
    script.src = src
    script.onload = () => finish()
    script.onerror = () => finish(loadError())
    document.head.append(script)
  })
}

export function prepareDrivePicker() {
  return prepared ??= Promise.all([
    googleWindow.google?.accounts ? Promise.resolve() : loadScript('https://accounts.google.com/gsi/client'),
    googleWindow.google?.picker ? Promise.resolve() : (async () => {
      if (!googleWindow.gapi) await loadScript('https://apis.google.com/js/api.js')
      await new Promise<void>((resolve, reject) => {
        if (!googleWindow.gapi) { reject(loadError()); return }
        googleWindow.gapi.load('picker', { callback: resolve, onerror: () => reject(loadError()),
          ontimeout: () => reject(loadError()), timeout: 12_000 })
      })
    })(),
  ]).then(() => {
    if (!googleWindow.google?.accounts || !googleWindow.google?.picker) throw loadError()
  }).catch(reason => { prepared = undefined; throw reason })
}

let access: { scope: string; token: string; expires: number } | undefined
export function clearDriveAccess() { access = undefined }
function tokenFor(scope: string) {
  return access?.scope === scope && Date.now() < access.expires ? access.token : undefined
}

export function chooseDriveFile(scope: string, signal: AbortSignal) {
  return new Promise<DriveFile | undefined>((resolve, reject) => {
    const oauth = googleWindow.google?.accounts?.oauth2
    const pickerApi = googleWindow.google?.picker
    if (!oauth || !pickerApi || !clientId || !project || !apiKey) { reject(loadError()); return }
    if (signal.aborted) { resolve(undefined); return }
    let picker: Picker | undefined
    let ended = false
    const finish = (file?: DriveFile, error?: Error) => {
      if (ended) return
      ended = true
      signal.removeEventListener('abort', abort)
      picker?.dispose()
      if (error) reject(error)
      else resolve(file)
    }
    const abort = () => finish()
    signal.addEventListener('abort', abort, { once: true })
    const show = (token: string) => {
      if (ended) return
      try {
        picker = new pickerApi.PickerBuilder().addView(pickerApi.ViewId.DOCS).setAppId(project).setDeveloperKey(apiKey)
          .setOAuthToken(token).setOrigin(location.origin).setLocale('ru').setCallback(result => {
            if (result.action === pickerApi.Action.CANCEL) finish()
            if (result.action !== pickerApi.Action.PICKED) return
            const item = result.docs?.[0]
            const link = item && (driveLink(item.url ?? '') ?? driveLink('https://drive.google.com/file/d/' + item.id + '/view'))
            if (!item || !link || !item.id || item.id !== link.id || /google-apps\.(folder|shortcut)$/.test(item.mimeType ?? '')) {
              finish(undefined, new Error('Выберите документ или файл, который можно открыть на Диске.'))
              return
            }
            finish({ url: link.original, name: item.name ?? '', mimeType: item.mimeType || link.mimeType })
          }).build()
        picker.setVisible(true)
      } catch { finish(undefined, loadError()) }
    }
    const token = tokenFor(scope)
    if (token) { show(token); return }
    try {
      oauth.initTokenClient({
        client_id: clientId, scope: 'https://www.googleapis.com/auth/drive.file', include_granted_scopes: false,
        callback: reply => {
          if (ended) return
          if (!reply.access_token || reply.error) {
            finish(undefined, new Error('Google не предоставил доступ. Проверьте аккаунт и повторите вход.'))
            return
          }
          access = { scope, token: reply.access_token, expires: Date.now() + Math.max(0, (Number(reply.expires_in) || 0) - 30) * 1000 }
          show(reply.access_token)
        },
        error_callback: reply => finish(undefined, reply.type === 'popup_closed' ? undefined
          : new Error('Не удалось открыть вход Google. Разрешите всплывающее окно в браузере.')),
      }).requestAccessToken({ prompt: 'select_account' })
    } catch { finish(undefined, loadError()) }
  })
}

const exportable = new Set([
  'application/vnd.google-apps.document', 'application/vnd.google-apps.spreadsheet',
  'application/vnd.google-apps.presentation', 'application/vnd.google-apps.drawing',
])
export async function drivePreviewPdf(file: DriveFile, scope: string, signal: AbortSignal) {
  const token = tokenFor(scope)
  const link = driveLink(file.url)
  if (!token || !link) return
  const type = file.mimeType || link.mimeType
  if (type !== 'application/pdf' && !exportable.has(type)) return
  const endpoint = new URL('https://www.googleapis.com/drive/v3/files/' + encodeURIComponent(link.id))
  if (type !== 'application/pdf') {
    endpoint.pathname += '/export'
    endpoint.searchParams.set('mimeType', 'application/pdf')
  } else endpoint.searchParams.set('alt', 'media')
  const headers = new Headers({ Authorization: 'Bearer ' + token })
  if (link.resourceKey) headers.set('X-Goog-Drive-Resource-Keys', link.id + '/' + link.resourceKey)
  const response = await fetch(endpoint, { headers, signal: AbortSignal.any([signal, AbortSignal.timeout(10_000)]),
    credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer' })
  if (response.status === 401 && access?.token === token) clearDriveAccess()
  if (!response.ok || !response.headers.get('Content-Type')?.toLowerCase().startsWith('application/pdf')) return
  const bytes = await response.arrayBuffer()
  if (bytes.byteLength > 20 * 1024 * 1024 || new TextDecoder().decode(bytes.slice(0, 5)) !== '%PDF-') return
  return new Blob([bytes], { type: 'application/pdf' })
}
