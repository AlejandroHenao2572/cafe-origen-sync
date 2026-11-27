import { useCallback, useEffect, useState } from 'react'
import { ApiError } from './client'

const CHANGED = 'cafe:changed'

/** Avisa a todas las vistas que los datos cambiaron (tras un sync, una decisión o un reinicio). */
export const notifyChanged = () => window.dispatchEvent(new Event(CHANGED))

/** Carga datos con estados de carga y error; recarga al cambiar deps, por intervalo o cuando hay cambios. */
export function useApi<T>(fn: () => Promise<T>, deps: unknown[] = [], intervalMs?: number) {
  const [data, setData] = useState<T>()
  const [error, setError] = useState<ApiError>()
  const [loading, setLoading] = useState(true)
  const [tick, setTick] = useState(0)
  const reload = useCallback(() => setTick((t) => t + 1), [])

  useEffect(() => {
    let alive = true
    setLoading(true)
    fn()
      .then((d) => alive && (setData(d), setError(undefined)))
      .catch((e) => alive && setError(e instanceof ApiError ? e : new ApiError(0, 'error_cliente', String(e), null)))
      .finally(() => alive && setLoading(false))
    return () => {
      alive = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, tick])

  useEffect(() => {
    window.addEventListener(CHANGED, reload)
    const id = intervalMs ? setInterval(reload, intervalMs) : undefined
    return () => {
      window.removeEventListener(CHANGED, reload)
      clearInterval(id)
    }
  }, [intervalMs, reload])

  return { data, error, loading, reload }
}
