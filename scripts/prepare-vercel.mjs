import { copyFile, mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { assertPublicBuild } from './check-public-build.mjs'
import { appSecurityPath, browserSecurityHeaders, widgetSecurityHeaders } from './browser-security-headers.mjs'

const output = process.argv[2]
if (!output) throw new Error('Provide the path to .vercel/output')
const checked = await assertPublicBuild(path.join(output, 'static'))
console.log('Проверено публичных файлов: ' + checked)
await writeFile(path.join(output, 'config.json'), JSON.stringify({
  version: 3,
  routes: [{ src: appSecurityPath, headers: browserSecurityHeaders, continue: true },
    { src: '/html-widget-frame\\.html', headers: widgetSecurityHeaders, continue: true }],
}))
const endpoint = path.join(output, 'functions', 'api', 'bookmark-preview.func')
await mkdir(endpoint, { recursive: true })
await copyFile(new URL('../server/bookmark-preview.cjs', import.meta.url), path.join(endpoint, 'index.cjs'))
await writeFile(path.join(endpoint, '.vc-config.json'), JSON.stringify({ runtime: 'nodejs22.x', handler: 'index.cjs', launcherType: 'Nodejs', maxDuration: 10 }))

