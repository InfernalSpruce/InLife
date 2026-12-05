import { useState } from 'react'
import { ArrowUpRight, Copy } from 'lucide-react'
import { saveCloudProject, validateCloudProject } from './cloudConfiguration'

const dashboard = 'https://supabase.com/dashboard'
const deploy = 'https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2FInfernalSpruce%2FInLife&env=VITE_SUPABASE_URL%2CVITE_SUPABASE_PUBLISHABLE_KEY'
const labels = ['Проект', 'Таблицы', 'Подключение']

export function CloudSetup({ settle }: { settle: () => Promise<boolean> }) {
  const [step, setStep] = useState(-1)
  const [status, setStatus] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [showWeb, setShowWeb] = useState(false)
  const go = (next: number) => {
    setStatus('')
    setError('')
    setStep(next)
  }

  if (step === -1) return <>
    <p>Ваши страницы и файлы сохраняются на этом устройстве. Подключите своё облако, чтобы видеть правки на других устройствах.</p>
    <div className="cloud-actions">
      <button className="button primary" onClick={() => go(0)}>Настроить синхронизацию</button>
      <button className="button secondary" onClick={() => go(2)}>У меня уже есть проект</button>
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
      <h3>Подключите этот компьютер</h3>
      <p>В Supabase нажмите <b>Connect</b> и скопируйте <b>Project URL</b>. Публичный ключ есть в <b>Project Settings → API Keys → Publishable key</b>.</p>
      <form onSubmit={async event => {
        event.preventDefault()
        const fields = new FormData(event.currentTarget)
        setError('')
        setBusy(true)
        try {
          const project = validateCloudProject(String(fields.get('url')), String(fields.get('key')))
          const response = await fetch(project.url + '/auth/v1/settings', {
            headers: { apikey: project.key }, redirect: 'error', signal: AbortSignal.timeout(8000),
          })
          if (!response.ok) throw new Error('Supabase не принял URL или ключ. Проверьте оба значения.')
          if (!await settle()) throw new Error('Правки ещё сохраняются. Повторите через несколько секунд.')
          saveCloudProject(project)
          location.reload()
        } catch (reason) {
          setError(reason instanceof TypeError || (reason instanceof DOMException && reason.name === 'TimeoutError')
            ? 'Не удалось связаться с Supabase. Проверьте интернет и адрес проекта.'
            : reason instanceof Error ? reason.message : 'Не удалось подключить проект.')
        } finally { setBusy(false) }
      }}>
        <label>Project URL<input name="url" type="url" required placeholder="https://….supabase.co" /></label>
        <label>Publishable key<input name="key" required placeholder="sb_publishable_…" autoComplete="off" /></label>
        <button type="submit" className="button primary" disabled={busy}>{busy ? 'Проверяем подключение…' : 'Проверить и перейти ко входу'}</button>
      </form>
      <button className="button ghost small" type="button" aria-expanded={showWeb} onClick={() => setShowWeb(!showWeb)}>Также хочу пользоваться в браузере</button>
      {showWeb && <p>Откройте <a href={deploy} target="_blank" rel="noopener noreferrer">установку на Vercel</a>, вставьте эти же два значения в поля Supabase и нажмите <b>Deploy</b>. Vercel выдаст свободный адрес. В Supabase добавьте его в <b>Authentication → URL Configuration → Site URL</b>.</p>}
    </>}
    {status && <p role="status">{status}</p>}
    {error && <p role="alert" className="error-text">{error}</p>}
  </section>
}
