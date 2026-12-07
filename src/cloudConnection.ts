export const cloudReadTimeout = 25_000
export const cloudWriteTimeout = 30_000
const passwordSignInTimeout = 60_000
const requestTimedOut = 'Supabase не ответил вовремя.'

export function cloudSignInMessage(error: { name: string; message: string; status?: number }) {
  return cloudStatusMessage(error.status) ?? (error.name === 'AuthRetryableFetchError'
    ? error.message === requestTimedOut
      ? 'Supabase не ответил за минуту. Повторите вход через несколько минут.'
      : 'Соединение с Supabase прервалось. Проверьте подключение и повторите вход.'
    : error.message)
}

export function cloudDeadline(ms: number, upstream?: AbortSignal | null) {
  const controller = new AbortController()
  const abort = () => controller.abort(upstream?.reason)
  if (upstream?.aborted) abort()
  else upstream?.addEventListener('abort', abort, { once: true })
  const timer = setTimeout(() => controller.abort(new DOMException(requestTimedOut, 'TimeoutError')), ms)
  return {
    signal: controller.signal,
    dispose() {
      clearTimeout(timer)
      upstream?.removeEventListener('abort', abort)
    },
  }
}

export function cloudStatusMessage(status?: number) {
  if (status === 540) return 'Проект Supabase приостановлен. Возобновите его в панели Supabase и повторите попытку.'
  if (status === 429) return 'Supabase ограничил запросы. Подождите немного и повторите попытку.'
  if (status === 408 || status === 504 || status === 522 || status === 524 || status === 544)
    return 'Supabase не успел ответить (HTTP ' + status + '). Повторите попытку.'
  if (status && status >= 500) return 'Supabase временно недоступен (HTTP ' + status + '). Повторите попытку.'
  return undefined
}

export function supabaseFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const url = new URL(input instanceof Request ? input.url : String(input))
  if (!url.pathname.startsWith('/auth/v1/')) return fetch(input, init)
  const passwordSignIn = url.pathname === '/auth/v1/token' && url.searchParams.get('grant_type') === 'password'
  const deadline = cloudDeadline(passwordSignIn ? passwordSignInTimeout : cloudReadTimeout,
    init?.signal ?? (input instanceof Request ? input.signal : undefined))
  return fetch(input, { ...init, signal: deadline.signal }).finally(deadline.dispose)
}

export async function checkCloudProject(project: { url: string; key: string }) {
  const deadline = cloudDeadline(cloudReadTimeout)
  try {
    let response: Response
    try {
      response = await fetch(project.url + '/auth/v1/settings', {
        headers: { apikey: project.key }, redirect: 'error', signal: deadline.signal,
      })
    } catch {
      throw new Error(deadline.signal.aborted
        ? 'Supabase не ответил за 25 секунд. Повторите проверку.'
        : 'Не удалось связаться с адресом проекта Supabase. Проверьте подключение и повторите попытку.')
    }
    if (response.ok) return
    if (response.status === 401 || response.status === 403)
      throw new Error('Supabase отклонил публичный ключ. Скопируйте ключ из того же проекта, что и адрес.')
    throw new Error(cloudStatusMessage(response.status) ?? 'Не удалось проверить проект Supabase (HTTP ' + response.status + ').')
  } finally { deadline.dispose() }
}
