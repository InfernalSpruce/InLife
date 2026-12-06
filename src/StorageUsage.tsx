import { useEffect, useRef, useState } from 'react'
import { HardDrive, X } from 'lucide-react'
import { cloud, cloudProjectUrl } from './storage'

const number = new Intl.NumberFormat('ru', { maximumFractionDigits: 2 })
function size(bytes: number) {
  return bytes >= 1e9 ? number.format(bytes / 1e9) + ' ГБ' : number.format(bytes / 1e6) + ' МБ'
}

export function StorageUsage({ ownerId, close }: { ownerId?: string; close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [used, setUsed] = useState<number>()
  const [count, setCount] = useState(0)
  const [limit, setLimit] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [refresh, setRefresh] = useState(0)
  const project = cloudProjectUrl && new URL(cloudProjectUrl).hostname.match(/^([a-z0-9]+)\.supabase\.co$/)?.[1]
  const profileKey = 'inlife:storage-limit:' + (cloudProjectUrl ?? '') + ':' + (ownerId ?? '')
  useEffect(() => { dialog.current?.showModal() }, [])
  useEffect(() => {
    try { setLimit(localStorage.getItem(profileKey) ?? '') } catch { }
  }, [profileKey])
  useEffect(() => {
    if (!cloud || !ownerId) return
    const bucket = cloud.storage.from('attachments')
    let active = true
    setBusy(true)
    setError('')
    void (async () => {
      let objects = 0
      let bytes = 0
      for (let offset = 0; active; offset += 1000) {
        const { data, error: failure } = await bucket.list(ownerId,
          { limit: 1000, offset, sortBy: { column: 'name', order: 'asc' } })
        if (failure) throw failure
        const files = data.filter(item => item.id)
        objects += files.length
        bytes += files.reduce((total, item) => {
          const value = Number(item.metadata?.size)
          return total + (Number.isSafeInteger(value) && value >= 0 ? value : 0)
        }, 0)
        if (data.length < 1000) break
      }
      if (active) { setUsed(bytes); setCount(objects) }
    })().catch(() => { if (active) setError('Не удалось получить размер вложений. Попробуйте снова.') })
      .finally(() => { if (active) setBusy(false) })
    return () => { active = false }
  }, [ownerId, refresh])
  const quota = Number(limit.replace(',', '.')) * 1e9
  return <dialog ref={dialog} onClose={close} className="cloud-dialog" aria-labelledby="usage-title">
    <div className="dialog-top">
      <h2 id="usage-title"><HardDrive size={19}/> Хранилище Supabase</h2>
      <button type="button" className="icon-button" aria-label="Закрыть" onClick={() => dialog.current?.close()}><X size={20}/></button>
    </div>
    {!ownerId || !cloud ? <p>Войдите в InLife, чтобы увидеть размер облачных вложений.</p> : <>
      {used !== undefined && <p><strong>{size(used)}</strong> занимают {number.format(count)} объектов вложений твоего аккаунта InLife.</p>}
      <label>Лимит для InLife, ГБ
        <input inputMode="decimal" value={limit} placeholder="Например, 1" onChange={event => {
          const next = event.target.value
          setLimit(next)
          try { localStorage.setItem(profileKey, next) } catch { }
        }} />
      </label>
      {used !== undefined && Number.isFinite(quota) && quota > 0 && <p>
        <strong>{size(Math.max(0, quota - used))}</strong> осталось по указанному лимиту.
      </p>}
      <p>Расчёт учитывает только вложения этого аккаунта InLife. Общий объём по всем проектам и расход квоты тарифа показывает Supabase.</p>
      <div className="cloud-actions">
        <button type="button" className="button secondary small" disabled={busy} onClick={() => setRefresh(value => value + 1)}>
          {busy ? 'Считаем…' : 'Обновить'}
        </button>
        {project && <a className="button ghost small" href={'https://supabase.com/dashboard/project/' + project + '/storage/buckets'}
          target="_blank" rel="noopener noreferrer">Открыть Supabase</a>}
      </div>
      {error && <p className="error-text" role="alert">{error}</p>}
    </>}
  </dialog>
}
