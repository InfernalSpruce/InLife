import { version } from '../package.json'

const releaseRepository = 'InfernalSpruce/InLife'
const tagPattern = /^v?(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/

export const androidVersion = typeof navigator === 'undefined' ? undefined
  : /\bInLifeAndroidUpdate\/(\d+\.\d+\.\d+)\b/.exec(navigator.userAgent)?.[1]

export function isNativeMessageSource(source: MessageEventSource | null, host: Window) {
  return source === null || source === host
}

export async function fetchNewRelease(signal: AbortSignal) {
  const response = await fetch(`https://api.github.com/repos/${releaseRepository}/releases/latest`, { signal })
  if (!response.ok) return null
  const release = await response.json()
  const tag: string = typeof release.tag_name === 'string' ? release.tag_name : ''
  const remote = tag.match(tagPattern)?.slice(1).map(Number)
  const local = (androidVersion ?? version).match(tagPattern)?.slice(1).map(Number)
  if (!remote || !local || release.draft || release.prerelease) return null
  const difference = remote.findIndex((part, index) => part !== local[index])
  if (difference < 0 || remote[difference] < local[difference]) return null
  const desktop = !androidVersion && location.hostname === 'inlife.example'
  const windows = desktop && tag.startsWith('v') && Array.isArray(release.assets) &&
    release.assets.some((asset: { name?: string; state?: string }) => asset?.name === 'InLife-Windows-x64.zip' && asset.state === 'uploaded')
  if (desktop && !windows) return null
  const apk = Array.isArray(release.assets) ? release.assets.find((asset: { name?: string; state?: string }) =>
    asset?.name === 'InLife-Android.apk' && asset.state === 'uploaded') : undefined
  const androidDigest = typeof apk?.digest === 'string' ? /^sha256:([a-f0-9]{64})$/.exec(apk.digest)?.[1] : undefined
  if (androidVersion && !androidDigest) return null
  return {
    tag,
    androidDigest,
    version: remote.join('.'),
    notes: typeof release.body === 'string' ? release.body.trim().slice(0, 12000) : '',
    windows,
    downloadUrl: androidVersion && androidDigest
      ? `https://github.com/${releaseRepository}/releases/download/${tag}/InLife-Android.apk`
      : windows
      ? `https://github.com/${releaseRepository}/releases/download/${tag}/InLife-Windows-x64.zip`
      : `https://github.com/${releaseRepository}/archive/refs/tags/${tag}.zip`,
    releaseUrl: `https://github.com/${releaseRepository}/releases/tag/${tag}`,
  }
}
