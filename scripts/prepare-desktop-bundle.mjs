import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { browserSecurityHeaders } from './browser-security-headers.mjs'

const index = join(process.argv[2], 'index.html')
const doc = await readFile(index, 'utf8')
const policy = browserSecurityHeaders['Content-Security-Policy'].replace("; frame-ancestors 'none'", '')
await writeFile(index, doc.replace('<head>', '<head>\n<meta http-equiv="Content-Security-Policy" content="' + policy + '">'))
