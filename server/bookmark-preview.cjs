const { lookup } = require('node:dns/promises')
const http = require('node:http')
const https = require('node:https')
const { BlockList, isIP } = require('node:net')

const blocked = new BlockList()
for (const [prefix, bits] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16],
  ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.88.99.0', 24], ['192.168.0.0', 16],
  ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 3],
]) blocked.addSubnet(prefix, bits)

function target(value, base) {
  if (typeof value !== 'string' || value.length > 2048) throw new Error('address')
  const url = new URL(value, base)
  const host = url.hostname.replace(/\.$/, '')
  if (url.href.length > 2048 || !['https:', 'http:'].includes(url.protocol) || url.username || url.password || url.port ||
    !/^[a-z0-9.-]+\.[a-z][a-z0-9-]*$/i.test(host) || isIP(host) ||
    /\.(?:localhost|local|internal|test|invalid|lan|home|arpa)$/i.test(host)) throw new Error('address')
  url.hash = ''
  return url
}

async function publicAddress(url, signal) {
  signal.throwIfAborted()
  const answers = await lookup(url.hostname, { family: 4, all: true })
  signal.throwIfAborted()
  if (!answers.length || answers.some(answer => blocked.check(answer.address))) throw new Error('address')
  return answers[0].address
}

function request(url, address, signal) {
  return new Promise((resolve, reject) => {
    const transport = url.protocol === 'https:' ? https : http
    transport.get(url, {
      signal, agent: false, family: 4, autoSelectFamily: false,
      lookup: (_name, _options, callback) => callback(null, address, 4),
      headers: { Accept: 'text/html,application/xhtml+xml', 'Accept-Encoding': 'identity', 'User-Agent': 'InLife-BookmarkPreview/1.0' },
      maxHeaderSize: 16384,
    }, resolve).on('error', reject)
  })
}

async function fetchPage(url, signal) {
  for (let hop = 0; hop < 4; hop++) {
    const response = await request(url, await publicAddress(url, signal), signal)
    if ([301, 302, 303, 307, 308].includes(response.statusCode) && response.headers.location) {
      response.destroy()
      url = target(response.headers.location, url)
      continue
    }
    const type = response.headers['content-type'] ?? ''
    if (response.statusCode < 200 || response.statusCode >= 300 || !/text\/html|application\/xhtml\+xml/i.test(type) ||
      !['', 'identity'].includes(response.headers['content-encoding'] ?? '')) {
      response.destroy()
      return
    }
    const chunks = []
    let size = 0
    for await (const chunk of response) {
      const remaining = 262144 - size
      chunks.push(chunk.subarray(0, remaining))
      size += Math.min(chunk.length, remaining)
      if (size >= 262144 || /<\/head\s*>/i.test(chunk.toString('latin1'))) break
    }
    const charset = /charset\s*=\s*["']?([\w-]+)/i.exec(type)?.[1] ?? 'utf-8'
    let decoder
    try { decoder = new TextDecoder(charset) } catch { decoder = new TextDecoder() }
    return { html: decoder.decode(Buffer.concat(chunks)), url }
  }
}

const entities = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' }
function clean(value, maxLength) {
  return (value ?? '').replace(/&(#x[\da-f]+|#\d+|amp|lt|gt|quot|apos|nbsp);/gi, (original, entity) => {
    if (!entity.startsWith('#')) return entities[entity.toLowerCase()] ?? original
    const code = /^#x/i.test(entity) ? Number.parseInt(entity.slice(2), 16) : Number(entity.slice(1))
    return code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff) ? String.fromCodePoint(code) : ''
  }).replace(/[\s\u0000-\u001f]+/g, ' ').trim().slice(0, maxLength)
}

async function metadata({ html, url }, signal) {
  const values = new Map()
  for (const match of html.matchAll(/<meta\b(?:[^<>"']|"[^"]*"|'[^']*')*>/gi)) {
    const attributes = new Map(Array.from(match[0].matchAll(/([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>\x60]+))/g),
      ([, key, double, single, unquoted]) => [key.toLowerCase(), double ?? single ?? unquoted]))
    const key = (attributes.get('property') ?? attributes.get('name'))?.toLowerCase()
    const content = attributes.get('content')
    if (key && content && !values.has(key)) values.set(key, content)
  }
  const title = clean(values.get('og:title') ?? values.get('twitter:title') ?? /<title\b[^>]*>([\s\S]*?)<\/title\s*>/i.exec(html)?.[1], 180)
  const description = clean(values.get('og:description') ?? values.get('description') ?? values.get('twitter:description'), 320)
  let image = ''
  const rawImage = clean(values.get('og:image:secure_url') ?? values.get('og:image') ?? values.get('twitter:image'), 2048)
  if (rawImage) {
    try {
      const candidate = target(rawImage, url)
      if (candidate.protocol === 'https:') {
        await publicAddress(candidate, signal)
        image = candidate.href
      }
    } catch { /* The other preview fields are still usable. */ }
  }
  return { title, description, image }
}

module.exports = async function bookmarkPreview(req, res) {
  res.setHeader('Cache-Control', 'no-store')
  res.setHeader('X-Content-Type-Options', 'nosniff')
  if (req.method !== 'POST') { res.setHeader('Allow', 'POST'); res.statusCode = 405; res.end(); return }
  if (req.headers['sec-fetch-site'] === 'cross-site' || !/^application\/json(?:;|$)/i.test(req.headers['content-type'] ?? '')) {
    res.statusCode = 400; res.end(); return
  }
  if (Number(req.headers['content-length']) > 4096) { res.statusCode = 413; res.end(); return }
  try {
    const signal = AbortSignal.timeout(6200)
    let body = req.body
    if (typeof body === 'string') body = JSON.parse(body)
    if (!body) {
      const chunks = []
      let size = 0
      for await (const chunk of req) {
        size += chunk.length
        if (size > 4096) { res.statusCode = 413; res.end(); return }
        chunks.push(chunk)
      }
      body = JSON.parse(Buffer.concat(chunks).toString('utf8'))
    }
    const page = await fetchPage(target(body?.url), signal)
    if (!page) { res.statusCode = 204; res.end(); return }
    const preview = await metadata(page, signal)
    res.setHeader('Content-Type', 'application/json; charset=utf-8')
    res.end(JSON.stringify(preview))
  } catch {
    res.statusCode = 204
    res.end()
  }
}
