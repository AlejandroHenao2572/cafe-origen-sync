import type { ReactNode } from 'react'
import type { ApiError } from '../api/client'

export function Loading({ label = 'Cargando…' }: { label?: string }) {
  return <p className="muted" role="status">{label}</p>
}

/** Muestra el error tal como lo devuelve la API: código, mensaje y request_id para rastrearlo en los logs. */
export function ErrorBox({ error, onRetry }: { error: ApiError; onRetry?: () => void }) {
  return (
    <div className="error" role="alert">
      <strong>{error.status ? `${error.status} · ${error.code}` : 'Sin conexión'}</strong>
      <span>{error.message}</span>
      {error.requestId && <code>request_id: {error.requestId}</code>}
      {onRetry && <button onClick={onRetry}>Reintentar</button>}
    </div>
  )
}

export function Empty({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="empty">
      <strong>{title}</strong>
      {children && <span>{children}</span>}
    </div>
  )
}
