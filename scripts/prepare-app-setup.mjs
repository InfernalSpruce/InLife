import { readFile, readdir, writeFile } from 'node:fs/promises'

const { version } = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'))
await writeFile(new URL('../dist/inlife-version.txt', import.meta.url), version + '\n')

const migrations = new URL('../supabase/', import.meta.url)
const names = (await readdir(migrations)).filter(name => /^\d{3}_[a-z_]+\.sql$/.test(name)).sort()
if (!names.length) throw new Error('No InLife migrations found')
const sources = await Promise.all(names.map(async name => {
  const source = (await readFile(new URL(name, migrations), 'utf8')).trim()
  return '-- ' + name + '\n' + source.replace(/^begin;\s*/i, '').replace(/\s*commit;$/i, '')
}))
await writeFile(new URL('../dist/cloud-setup.sql', import.meta.url), 'begin;\n\n' + sources.join('\n\n') + '\n\ncommit;\n')
