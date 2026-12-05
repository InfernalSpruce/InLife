import { readdir, readFile } from 'node:fs/promises'
import path from 'node:path'
import { unzipSync } from 'fflate'

const sensitive = [
  ['приватный ключ', /-----BEGIN (?:[A-Z]+ )*PRIVATE KEY-----/],
  ['секретный ключ Supabase', /sb_secret_[a-z0-9_-]{16,}/i],
  ['токен GitHub', /(?:gh[pousr]_[a-z0-9]{30,}|github_pat_[a-z0-9_]{40,})/i],
  ['секрет OAuth Google', /GOCSPX-[a-z0-9_-]{12,}/i],
  ['токен Google', /ya29\.[a-z0-9_-]{20,}/i],
  ['строка подключения Postgres', /postgres(?:ql)?:\/\/[^\s/"']+:[^\s@"']+@[^\s/"']+/i],
  ['секретный ключ Vercel', /vcp_[a-z0-9_-]{16,}/i],
]
const credentialKey = /(?:password|passwd|secret|private_key|service_role|access_token|refresh_token|database_url|connection_string)/i

async function localSecrets() {
  const values = new Map()
  for (const [key, value] of Object.entries(process.env)) {
    if (credentialKey.test(key) && value && value.length >= 12) values.set(key, value)
  }
  for (const file of ['.env', '.env.local', '.env.production', '.env.production.local']) {
    let source
    try { source = await readFile(new URL('../' + file, import.meta.url), 'utf8') }
    catch (error) { if (error.code === 'ENOENT') continue; throw error }
    for (const line of source.split(/\r?\n/)) {
      const match = /^(?:export\s+)?([\w]+)\s*=\s*(.*?)\s*$/.exec(line.trim())
      if (!match || !credentialKey.test(match[1])) continue
      const value = match[2].replace(/^(["'])(.*)\1$/,'$2')
      if (value.length >= 8) values.set(match[1], value)
    }
  }
  return values
}

export async function assertPublicBuild(dir) {
  const prohibited = await localSecrets()
  const findings = []
  let checked = 0
  function inspect(name, source) {
    checked++
    if (name.endsWith('.json')) {
      let value
      try { value = JSON.parse(source) } catch { }
      if (value?.schema === 1 && Array.isArray(value.pages) && Array.isArray(value.databases)) {
        findings.push(name + ': архив личного пространства')
      }
    }
    for (const [label, pattern] of sensitive) if (pattern.test(source)) findings.push(name + ': ' + label)
    for (const [key, value] of prohibited) if (source.includes(value) || source.includes(JSON.stringify(value).slice(1, -1))) {
      findings.push(name + ': значение ' + key)
    }
    for (const match of source.matchAll(/\beyJ[a-z0-9_-]+\.(eyJ[a-z0-9_-]+)\.[a-z0-9_-]+/gi)) {
      let payload
      try { payload = JSON.parse(Buffer.from(match[1], 'base64url').toString('utf8')) } catch { continue }
      if (payload.role !== 'anon') { findings.push(name + ': JWT с закрытыми правами'); break }
    }
  }
  async function visit(abs) {
    for (const child of await readdir(abs, { withFileTypes: true })) {
      const file = path.join(abs, child.name)
      const name = path.relative(dir, file)
      if (/(?:^\.env(?:\.|$)|\.map$|^\.git$|^\.vercel$|\.(?:pem|key|p12|pfx)$)/i.test(child.name) || child.isSymbolicLink()) {
        findings.push(name + ': файл нельзя публиковать')
        continue
      }
      if (child.isDirectory()) { await visit(file); continue }
      if (/\.apk$/i.test(child.name)) {
        const archive = unzipSync(await readFile(file), { filter: item =>
          /^(?:assets\/site\/.*\.(?:html?|js|mjs|css|json|txt|svg)|classes\d*\.dex)$/i.test(item.name) })
        if (!archive['assets/site/index.html']) throw new Error(name + ': отсутствуют проверяемые ресурсы приложения')
        for (const [entry, bytes] of Object.entries(archive)) inspect(name + '/' + entry, Buffer.from(bytes).toString('utf8'))
        continue
      }
      if (!/\.(?:html?|js|mjs|css|json|txt|svg|xml|webmanifest)$/i.test(child.name)) continue
      inspect(name, await readFile(file, 'utf8'))
    }
  }
  await visit(dir)
  if (findings.length) throw new Error('Выпуск остановлен.\n' + findings.join('\n'))
  return checked
}
