import { writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { browserSecurityHeaders, widgetSecurityHeaders } from './browser-security-headers.mjs'

const format = headers => Object.entries(headers).map(pair => pair.join(': ')).join('\n') + '\n'
await writeFile(process.argv[2], format(browserSecurityHeaders))
await writeFile(join(dirname(process.argv[2]), 'widget-security-headers.txt'), format(widgetSecurityHeaders))
