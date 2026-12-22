import { useState } from 'react'
import { Copy, ExternalLink, RefreshCw } from 'lucide-react'
import migration from '../supabase/009_page_share_access.sql?raw'

export function ShareSchemaUpgrade({ projectUrl, recheck }: { projectUrl?: string; recheck: () => void }) {
  const [copied, setCopied] = useState(false)
  const [manual, setManual] = useState(false)
  const ref = /^https:\/\/([a-z0-9]+)\.supabase\.co\/?$/.exec(projectUrl ?? '')?.[1]
  const editor = ref ? 'https://supabase.com/dashboard/project/' + ref + '/sql/new' : 'https://supabase.com/dashboard'
  return <div className="share-feedback">
    <p className="share-note">Для пароля и выбора вложенных страниц требуется обновление базы. Выполните только этот SQL один раз в своём проекте Supabase. Обычная ссылка уже доступна.</p>
    <button className="button secondary small" type="button" onClick={async () => {
      try { await navigator.clipboard.writeText(migration); setCopied(true) }
      catch { setManual(true) }
    }}><Copy size={14}/>{copied ? 'SQL скопирован' : 'Скопировать обновление SQL'}</button>
    {manual && <textarea aria-label="SQL обновления" readOnly rows={5} value={migration} onFocus={event => event.currentTarget.select()}/>}
    <a className="button ghost small" href={editor} target="_blank" rel="noopener noreferrer"><ExternalLink size={14}/> Открыть SQL Editor</a>
    <p className="share-note">Вставьте SQL и нажмите Run, затем проверьте доступ снова.</p>
    <button className="button ghost small" type="button" onClick={recheck}><RefreshCw size={14}/> Проверить обновление</button>
  </div>
}
