import { mkdir, writeFile } from 'node:fs/promises'
import { appSecurityPath, browserSecurityHeaders, widgetFramePath, widgetSecurityHeaders } from './browser-security-headers.mjs'

const headers = values => Object.entries(values).map(([key, value]) => ({ key, value }))
const root = new URL('../', import.meta.url)
const vercel = {
  $schema: 'https://openapi.vercel.sh/vercel.json',
  framework: 'vite',
  headers: [{ source: appSecurityPath, headers: headers(browserSecurityHeaders) },
    { source: widgetFramePath, headers: headers(widgetSecurityHeaders) }],
}
await writeFile(new URL('vercel.json', root), JSON.stringify(vercel, null, 2) + '\n')
await mkdir(new URL('deploy/', root), { recursive: true })
const caddy = (matcher, values) => 'header ' + matcher + ' {\n' +
  Object.entries(values).map(([key, value]) => '  ' + key + ' ' + JSON.stringify(value)).join('\n') + '\n}\n'
await writeFile(new URL('deploy/caddy-security.caddy', root),
  '@inlife-app not path ' + widgetFramePath + '\n@inlife-widget path ' + widgetFramePath + '\n' +
  caddy('@inlife-app', browserSecurityHeaders) + caddy('@inlife-widget', widgetSecurityHeaders))
