import { useEffect, useRef, useState } from 'react'
import { ChevronRight } from 'lucide-react'
import { cloud, cloudProjectUrl } from './storage'

const number = new Intl.NumberFormat('ru', { maximumFractionDigits: 2 })
function size(bytes: number) {
  return bytes >= 1e9 ? number.format(bytes / 1e9) + ' ГБ' : number.format(bytes / 1e6) + ' МБ'
}

type ProjectUsage = { database_bytes: number; workspace_bytes: number; workspace_count: number }

export function StorageUsage({ ownerId, active }: { ownerId?: string; active: boolean }) {
  const [used, setUsed] = useState<number>()
  const [count, setCount] = useState(0)
  const [limit, setLimit] = useState('')
  const [error, setError] = useState('')
  const [database, setDatabase] = useState<ProjectUsage>()
  const [busy, setBusy] = useState(false)
  const [refresh, setRefresh] = useState(0)
  const cache = useRef<{ ownerId: string; updated: number; refresh: number } | undefined>(undefined)
  const project = cloudProjectUrl && new URL(cloudProjectUrl).hostname.match(/^([a-z0-9]+)\.supabase\.co$/)?.[1]
  const dashboard = project ? 'https://supabase.com/dashboard/project/' + project : ''
  const profileKey = 'inlife:storage-limit:' + (cloudProjectUrl ?? '') + ':' + (ownerId ?? '')
  useEffect(() => {
    try { setLimit(localStorage.getItem(profileKey) ?? import.meta.env.VITE_INLIFE_STORAGE_LIMIT_GB ?? '') } catch { }
  }, [profileKey])
  useEffect(() => {
    if (!active || !cloud || !ownerId) return
    if (cache.current?.ownerId === ownerId && cache.current.refresh === refresh && Date.now() - cache.current.updated < 60_000) return
    const client = cloud
    const bucket = client.storage.from('attachments')
    const controller = new AbortController()
    setBusy(true)
    setError('')
    void Promise.allSettled([
      (async () => {
        let objects = 0
        let bytes = 0
        for (let offset = 0; ; offset += 1000) {
          controller.signal.throwIfAborted()
          const { data, error: failure } = await bucket.list(ownerId,
            { limit: 1000, offset, sortBy: { column: 'name', order: 'asc' } }, { signal: controller.signal })
          if (failure) throw failure
          const files = data.filter(item => item.id)
          objects += files.length
          bytes += files.reduce((total, item) => {
            const value = Number(item.metadata?.size)
            if (!Number.isSafeInteger(value) || value < 0) throw new Error('Missing file size')
            return total + value
          }, 0)
          if (data.length < 1000) break
        }
        return { objects, bytes }
      })(),
      client.rpc('inlife_project_usage').abortSignal(controller.signal).then(result => {
        if (result.error) throw result.error
        const data = result.data as ProjectUsage
        if (![data?.database_bytes, data?.workspace_bytes, data?.workspace_count].every(Number.isFinite)) throw new Error('Invalid stats')
        return data
      }),
    ]).then(([files, db]) => {
      if (controller.signal.aborted) return
      if (files.status === 'fulfilled') {
        setUsed(files.value.bytes)
        setCount(files.value.objects)
        cache.current = { ownerId, refresh, updated: Date.now() }
      } else setError('Не удалось посчитать размер вложений.')
      setDatabase(db.status === 'fulfilled' ? db.value : undefined)
      setBusy(false)
    })
    return () => controller.abort()
  }, [active, ownerId, refresh])
  const quota = Number(limit.replace(',', '.')) * 1e9
  const known = used !== undefined && Number.isFinite(quota) && quota > 0
  return <details className="settings-storage">
    <summary className="settings-storage-summary">
      <span>Хранилище Supabase</span>
      <span className="settings-storage-value">{known ? size(used) + ' из ' + size(quota) : used !== undefined ? size(used) : ownerId ? '—' : 'Вход не выполнен'}</span>
      <ChevronRight className="settings-storage-chevron" size={15} aria-hidden="true"/>
      <progress aria-label="Использование лимита вложений InLife" max={100}
        value={known ? Math.min(100, used / quota * 100) : busy ? undefined : 0} />
    </summary>
    <div className="settings-storage-detail">
    {!ownerId || !cloud ? <p>Войди в InLife, чтобы увидеть статистику своего проекта.</p> : <>
      {used !== undefined && <dl>
        <dt>Вложения InLife</dt><dd>{size(used)} · {number.format(count)} объектов</dd>
        {known && <><dt>Остаток по лимиту InLife</dt><dd>{size(Math.max(0, quota - used))}</dd></>}
      </dl>}
      <label>Лимит вложений InLife, ГБ
        <input inputMode="decimal" value={limit} placeholder="Например, 1" onChange={event => {
          const next = event.target.value
          setLimit(next)
          try { localStorage.setItem(profileKey, next) } catch { }
        }} />
      </label>
      <p>В этот расчёт входят только файлы твоего аккаунта InLife. Общую квоту организации смотри в Supabase.</p>
      {database ? <>
        <dl>
          <dt>База PostgreSQL</dt><dd>{size(database.database_bytes)}</dd>
          <dt>Мои документы</dt><dd>{size(database.workspace_bytes)} · {number.format(database.workspace_count)} пространств</dd>
        </dl>
        <p>Размер базы включает данные и индексы проекта. Размер документов показывает объём сохранённых заметок и таблиц твоего аккаунта, без вложений.</p>
      </> : !busy && <p>Размер базы доступен после установки миграции inlife_project_usage.</p>}
      <div className="cloud-actions">
        <button type="button" className="button secondary small" disabled={busy} onClick={() => setRefresh(value => value + 1)}>
          {busy ? 'Считаем…' : 'Обновить'}
        </button>
        {dashboard && <>
          <a className="button ghost small" href={dashboard + '/storage/buckets'} target="_blank" rel="noopener noreferrer">Файлы Supabase</a>
          <a className="button ghost small" href={dashboard + '/observability/database'} target="_blank" rel="noopener noreferrer">Диск и Disk IO</a>
        </>}
      </div>
      {error && <p className="error-text" role="alert">{error}</p>}
    </>}
    </div>
  </details>
}
