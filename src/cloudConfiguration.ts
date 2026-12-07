const configKey = 'inlife:cloud-project'
export const isNativeAndroid = typeof navigator !== 'undefined' && /\bInLifeAndroid\/1\b/.test(navigator.userAgent)

export function validateCloudProject(rawUrl: string, key: string) {
  let url: URL
  const invalidUrl = 'Вставьте Project URL из Supabase. Он заканчивается на .supabase.co.'
  try { url = new URL(rawUrl.trim()) } catch { throw new Error(invalidUrl) }
  if (url.protocol !== 'https:' || !/^[a-z0-9]+\.supabase\.co$/.test(url.hostname) ||
    url.port || url.username || url.password || url.pathname !== '/' || url.search || url.hash) {
    throw new Error(invalidUrl)
  }
  if (!/^sb_publishable_[a-zA-Z0-9_-]+$/.test(key.trim())) {
    throw new Error('Выберите ключ Publishable, который начинается на sb_publishable_.')
  }
  return { url: url.origin, key: key.trim() }
}

export function readCloudProject() {
  try {
    const saved = JSON.parse(localStorage.getItem(configKey) ?? 'null')
    return saved ? validateCloudProject(saved.url, saved.key) : null
  } catch {
    return null
  }
}

export function saveCloudProject(project: ReturnType<typeof validateCloudProject>) {
  localStorage.setItem(configKey, JSON.stringify(project))
  sessionStorage.setItem('inlife:show-cloud-sign-in', '1')
}
