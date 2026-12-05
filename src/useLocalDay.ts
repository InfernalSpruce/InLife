import { useEffect, useState } from 'react'
import { localDateKey } from './calendarDates'

export function useLocalDay(enabled: boolean) {
  const [day, setDay] = useState(localDateKey)
  useEffect(() => {
    if (!enabled) return
    let timeout: ReturnType<typeof setTimeout>
    function refresh() {
      clearTimeout(timeout)
      const now = new Date()
      setDay(localDateKey(now))
      const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1)
      timeout = setTimeout(refresh, midnight.getTime() - now.getTime() + 100)
    }
    refresh()
    window.addEventListener('focus', refresh)
    document.addEventListener('visibilitychange', refresh)
    return () => {
      clearTimeout(timeout)
      window.removeEventListener('focus', refresh)
      document.removeEventListener('visibilitychange', refresh)
    }
  }, [enabled])
  return day
}
