import { readFile, readdir, writeFile } from 'node:fs/promises'
import { createInterface } from 'node:readline/promises'
import { spawnSync } from 'node:child_process'
import { stdin, stdout } from 'node:process'

const root = new URL('../', import.meta.url)
const migrations = new URL('supabase/', root)
const mode = process.argv[2]
if (mode !== undefined && mode !== '--init-db') throw new Error('npm run setup [-- --init-db]')

if (mode === '--init-db') {
  if (!process.env.PGHOST || !process.env.PGUSER || !process.env.PGDATABASE) {
    throw new Error('Задайте PGHOST, PGUSER и PGDATABASE для новой базы Supabase.')
  }
  const names = (await readdir(migrations)).filter(name => /^\d{3}_[a-z_]+\.sql$/.test(name)).sort()
  if (!names.length) throw new Error('Файлы миграций не найдены.')
  const sql = await Promise.all(names.map(async name => {
    const source = (await readFile(new URL(name, migrations), 'utf8')).trim()
    return source.replace(/^begin;\s*/i, '').replace(/\s*commit;$/i, '')
  }))
  const result = spawnSync('psql', ['-X', '-v', 'ON_ERROR_STOP=1', '-1', '-f', '-'], {
    env: { ...process.env, PGSSLMODE: process.env.PGSSLMODE || 'verify-full' },
    input: sql.join('\n\n'),
    stdio: ['pipe', 'inherit', 'inherit'],
  })
  if (result.error) throw result.error
  if (result.status !== 0) throw new Error('Схема базы не установлена.')
  console.log('Схема InLife установлена.')
} else {
  const consoleInput = createInterface({ input: stdin, output: stdout })
  try {
    const url = new URL((await consoleInput.question('URL проекта Supabase: ')).trim())
    if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash || url.pathname !== '/') {
      throw new Error('Нужен HTTPS-адрес проекта без пути и параметров.')
    }
    const key = (await consoleInput.question('Публичный ключ Supabase (sb_publishable_…): ')).trim()
    if (!/^sb_publishable_[\w-]+$/.test(key)) throw new Error('Укажите ключ типа Publishable.')
    const response = await fetch(new URL('/auth/v1/settings', url), {
      headers: { apikey: key },
      redirect: 'error',
      signal: AbortSignal.timeout(10_000),
    })
    if (!response.ok) throw new Error(`Supabase отклонил запрос (HTTP ${response.status}).`)
    await writeFile(new URL('.env.local', root), `VITE_SUPABASE_URL=${url.origin}\nVITE_SUPABASE_PUBLISHABLE_KEY=${key}\n`, { flag: 'wx' })
    console.log('.env.local создан. Для новой базы установите схему и запустите npm run dev.')
  } finally {
    consoleInput.close()
  }
}
