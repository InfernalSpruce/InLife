import { useState } from 'react'
import { ArrowUpRight, Copy } from 'lucide-react'
import { checkCloudProject } from './cloudConnection'
import { saveCloudProject, validateCloudProject } from './cloudConfiguration'

const dashboard = 'https://supabase.com/dashboard'
const deploy = 'https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2FInfernalSpruce%2FInLife&env=VITE_SUPABASE_URL%2CVITE_SUPABASE_PUBLISHABLE_KEY'
const labels = ['Проект', 'Таблицы', 'Подключение', 'Веб-доступ']
const guideUrl = 'https://github.com/InfernalSpruce/InLife/blob/main/docs/SYNC.md'

export function CloudSetup({ settle, existing, guide, back }: { settle: () => Promise<boolean>; existing?: boolean; guide?: boolean; back?: () => void }) {
  const [step, setStep] = useState(guide ? 3 : existing ? 2 : -1)
  const [status, setStatus] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const go = (next: number) => {
    setStatus('')
    setError('')
    setStep(next)
  }

  if (step === -1) return <>
    <p>Если InLife уже синхронизируется на другом устройстве, подключите здесь тот же проект Supabase.</p>
    <div className="cloud-actions">
      <button className="button primary" onClick={() => go(0)}>Настроить синхронизацию</button>
      <button className="button secondary" onClick={() => go(2)}>Подключить существующий проект</button>
    </div>
  </>

  return <section className="cloud-setup">
    <ol className="cloud-setup-steps" aria-label="Шаги настройки">
      {labels.map((label, index) => <li key={label} aria-current={index === step ? 'step' : undefined}>
        <button type="button" className="button ghost small" disabled={busy} onClick={() => go(index)}>{index + 1}. {label}</button>
      </li>)}
    </ol>

    {step === 0 && <>
      <h3>Создайте свой проект Supabase</h3>
      <p>Войдите или зарегистрируйтесь в браузере. В панели Supabase выберите <b>New project</b>, назовите его InLife и дождитесь создания. Если Supabase попросит выбрать организацию, создайте личную.</p>
      <a className="button secondary small" href={dashboard} target="_blank" rel="noopener noreferrer">Открыть Supabase <ArrowUpRight size={14}/></a>
      <div className="cloud-actions"><button className="button primary" onClick={() => go(1)}>Проект создан</button></div>
    </>}

    {step === 1 && <>
      <h3>Создайте таблицы и пользователя InLife</h3>
      <ol>
        <li>В проекте откройте <b>SQL Editor → New query</b>. Скопируйте скрипт ниже, вставьте его в редактор и нажмите <b>Run</b>.</li>
        <li>Откройте <b>Authentication → Users → Add user → Create user</b>. Задайте почту и пароль для входа в InLife.</li>
      </ol>
      <p>Скрипт запускается один раз в новом проекте. Если таблицы InLife уже есть, перейдите к подключению.</p>
      <button className="button secondary small" type="button" onClick={async () => {
        setError('')
        try {
          const response = await fetch('/cloud-setup.sql')
          if (!response.ok || response.headers.get('content-type')?.includes('text/html')) throw new Error()
          await navigator.clipboard.writeText(await response.text())
          setStatus('Скрипт скопирован.')
        } catch { setError('Не удалось скопировать. Откройте файл SQL и скопируйте его содержимое.') }
      }}><Copy size={14}/> Скопировать скрипт</button>
      <a className="button ghost small" href="/cloud-setup.sql" download>Скачать SQL</a>
      <div className="cloud-actions"><button className="button primary" onClick={() => go(2)}>Таблицы и пользователь готовы</button></div>
    </>}

    {step === 2 && <>
      <h3>Подключите это устройство</h3>
      <p>В Supabase нажмите <b>Connect</b> и скопируйте <b>Project URL</b>. Публичный ключ есть в <b>Project Settings → API Keys → Publishable key</b>.</p>
      <p>Затем войдите с той же почтой и паролем InLife. Проект, таблицы и пользователя достаточно создать один раз.</p>
      {guide ? <p>На другом устройстве откройте <b>Войти → Подключить существующий проект</b>, введите адрес и ключ, затем войдите под тем же аккаунтом.</p> : <form onSubmit={async event => {
        event.preventDefault()
        const fields = new FormData(event.currentTarget)
        setError('')
        setBusy(true)
        try {
          const project = validateCloudProject(String(fields.get('url')), String(fields.get('key')))
          await checkCloudProject(project)
          if (!await settle()) throw new Error('Правки ещё сохраняются. Повторите через несколько секунд.')
          saveCloudProject(project)
          location.reload()
        } catch (reason) {
          setError(reason instanceof Error ? reason.message : 'Не удалось подключить проект.')
        } finally { setBusy(false) }
      }}>
        <label>Адрес проекта<input name="url" type="url" autoCapitalize="none" spellCheck={false} required placeholder="https://….supabase.co" /></label>
        <label>Публичный ключ<input name="key" autoCapitalize="none" spellCheck={false} required placeholder="sb_publishable_…" autoComplete="off" /></label>
        <button type="submit" className="button primary" disabled={busy}>{busy ? 'Проверяем подключение…' : 'Проверить и перейти ко входу'}</button>
      </form>}
      <div className="cloud-actions"><button className="button secondary" type="button" disabled={busy} onClick={() => go(3)}>Настроить веб-доступ</button></div>
    </>}
    {step === 3 && <>
      <h3>Откройте InLife в браузере</h3>
      <p>Для сайта используйте тот же проект Supabase, к которому уже подключён InLife.</p>
      <ol>
        <li>Откройте настройку Vercel, войдите и подключите GitHub. Выберите аккаунт, в котором Vercel создаст копию репозитория InLife.</li>
        <li>В поле <code>VITE_SUPABASE_URL</code> вставьте <b>Project URL</b>, а в <code>VITE_SUPABASE_PUBLISHABLE_KEY</code> — публичный ключ этого проекта. Используйте ключ <code>sb_publishable_…</code>. Секретный ключ и пароль базы держите в Supabase.</li>
        <li>Нажмите <b>Deploy</b>. Готовый адрес найдёте в <b>Settings → Domains</b>. Там же можно проверить доступность другого адреса или подключить свой домен.</li>
        <li>В Supabase откройте <b>Authentication → URL Configuration</b> и укажите адрес сайта в <b>Site URL</b>.</li>
        <li>Откройте сайт InLife и войдите с той же почтой и паролем. Проверьте, что ваши заметки видны в браузере. Если они пока только на устройстве, выберите «Скопировать заметки с устройства» в списке пространств.</li>
      </ol>
      <div className="cloud-actions">
        <a className="button primary" href={deploy} target="_blank" rel="noopener noreferrer">Открыть настройку Vercel <ArrowUpRight size={14}/></a>
        <a className="button secondary" href={guideUrl} target="_blank" rel="noopener noreferrer">Инструкция на GitHub <ArrowUpRight size={14}/></a>
      </div>
    </>}
    {back && <button className="button ghost small" type="button" disabled={busy} onClick={back}>{guide ? 'Вернуться к синхронизации' : 'Вернуться ко входу'}</button>}
    {status && <p role="status">{status}</p>}
    {error && <p role="alert" className="error-text">{error}</p>}
  </section>
}
