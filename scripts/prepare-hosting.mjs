import { mkdir, writeFile } from 'node:fs/promises'
import { browserSecurityHeaders } from './browser-security-headers.mjs'

const entries = Object.entries(browserSecurityHeaders)
const root = new URL('../', import.meta.url)
const vercel = {
  $schema: 'https://openapi.vercel.sh/vercel.json',
  framework: 'vite',
  headers: [{ source: '/(.*)', headers: entries.map(([key, value]) => ({ key, value })) }],
}
await writeFile(new URL('vercel.json', root), JSON.stringify(vercel, null, 2) + '\n')
await mkdir(new URL('deploy/', root), { recursive: true })
const caddy = entries.map(([key, value]) => `  ${key} ${JSON.stringify(value)}`).join('\n')
await writeFile(new URL('deploy/caddy-security.caddy', root), `header {\n${caddy}\n}\n`)
