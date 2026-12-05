import { version } from '../package.json'

const releaseRepository = 'InfernalSpruce/InLife'
const tagPattern = /^v?(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/

export async function fetchNewRelease(signal: AbortSignal) {
  const response = await fetch(`https://api.github.com/repos/${releaseRepository}/releases/latest`, { signal })
  if (!response.ok) return null
  const release = await response.json()
  const tag: string = typeof release.tag_name === 'string' ? release.tag_name : ''
  const remote = tag.match(tagPattern)?.slice(1).map(Number)
  const local = version.match(tagPattern)?.slice(1).map(Number)
  if (!remote || !local || release.draft || release.prerelease) return null
  const difference = remote.findIndex((part, index) => part !== local[index])
  if (difference < 0 || remote[difference] < local[difference]) return null
  const windows = location.hostname === 'inlife.example' && Array.isArray(release.assets) &&
    release.assets.some((asset: { name?: string }) => asset?.name === 'InLife-Windows-x64.zip')
  return {
    tag,
    version: remote.join('.'),
    notes: typeof release.body === 'string' ? release.body.trim().slice(0, 12000) : '',
    windows,
    downloadUrl: windows
      ? `https://github.com/${releaseRepository}/releases/download/${tag}/InLife-Windows-x64.zip`
      : `https://github.com/${releaseRepository}/archive/refs/tags/${tag}.zip`,
    releaseUrl: `https://github.com/${releaseRepository}/releases/tag/${tag}`,
  }
}
