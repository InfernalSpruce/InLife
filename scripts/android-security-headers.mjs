import { writeFile } from 'node:fs/promises'
import { browserSecurityHeaders } from './browser-security-headers.mjs'

await writeFile(process.argv[2], Object.entries(browserSecurityHeaders).map(pair => pair.join(': ')).join('\n') + '\n')
