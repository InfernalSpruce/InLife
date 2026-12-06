import { useLayoutEffect, useRef, useState } from 'react'
import { MessageSquarePlus, X } from 'lucide-react'
import { cloud } from './storage'

let browserId: string | undefined
function feedbackDevice() {
  if (browserId) return browserId
  const key = 'inlife-feedback-device'
  try {
    browserId = localStorage.getItem(key) || crypto.randomUUID()
    localStorage.setItem(key, browserId)
  } catch { browserId = crypto.randomUUID() }
  return browserId
}

export function FeedbackButton({ settings = false }: { settings?: boolean }) {
  const [open, setOpen] = useState(false)
  if (!cloud) return settings ? <a className="view-menu-item" href="https://github.com/InfernalSpruce/InLife/issues/new"
    target="_blank" rel="noopener noreferrer"><MessageSquarePlus size={16}/> Обратная связь на GitHub</a> : null
  return <>
    <button className={settings ? 'view-menu-item' : 'button ghost small feedback-trigger'} type="button" onClick={() => setOpen(true)}>
      <MessageSquarePlus size={16}/> {settings ? 'Обратная связь' : 'Отзыв об InLife'}
    </button>
    {open && <FeedbackDialog close={() => setOpen(false)}/>}
  </>
}

function FeedbackDialog({ close }: { close: () => void }) {
  const ref = useRef<HTMLDialogElement>(null)
  const [kind, setKind] = useState<'bug' | 'idea'>('idea')
  const [message, setMessage] = useState('')
  const [state, setState] = useState<'idle' | 'sending' | 'sent' | 'error' | 'limited'>('idle')
  useLayoutEffect(() => { ref.current?.showModal() }, [])
  return <dialog ref={ref} className="cloud-dialog feedback-dialog" aria-label="Отзыв об InLife"
    onCancel={event => { event.preventDefault(); if (state !== 'sending') close() }}>
    <header className="dialog-top"><h2>Отзыв об InLife</h2>
      <button className="icon-button" disabled={state === 'sending'} type="button" aria-label="Закрыть" onClick={close}><X size={17}/></button>
    </header>
    {state === 'sent' ? <p role="status">Спасибо! Отзыв отправлен.</p> : <form onSubmit={async event => {
      event.preventDefault()
      if (!cloud || !navigator.onLine || message.trim().length < 8 || state === 'sending') {
        if (!navigator.onLine) setState('error')
        return
      }
      setState('sending')
      try {
        const { data, error } = await cloud.rpc('send_inlife_feedback', {
          feedback_kind: kind, feedback_message: message.trim(), sender_device: feedbackDevice(),
        }).abortSignal(AbortSignal.timeout(10_000))
        setState(error ? 'error' : data ? 'sent' : 'limited')
      } catch { setState('error') }
    }}>
      <div className="feedback-kind" role="group" aria-label="Тип отзыва">
        <button type="button" className="button small" aria-pressed={kind === 'idea'} onClick={() => setKind('idea')}>Предложение</button>
        <button type="button" className="button small" aria-pressed={kind === 'bug'} onClick={() => setKind('bug')}>Ошибка</button>
      </div>
      <label>{kind === 'bug' ? 'Что произошло?' : 'Что можно улучшить?'}
        <textarea value={message} minLength={8} maxLength={1800} rows={5} autoFocus disabled={state === 'sending'} required
          onChange={event => setMessage(event.target.value)} />
      </label>
      {state === 'error' && <p className="error-text" role="alert">Отзыв не отправился. Проверь подключение и повтори.</p>}
      {state === 'limited' && <p className="error-text" role="alert">Сейчас слишком много отправок. Попробуй чуть позже.</p>}
      <button className="button primary small" disabled={message.trim().length < 8 || state === 'sending'} type="submit">
        {state === 'sending' ? 'Отправляем…' : 'Отправить отзыв'}
      </button>
    </form>}
  </dialog>
}
