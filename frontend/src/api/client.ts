// Cliente tipado generado del contrato OpenAPI de FastAPI (npm run gen:api). Si la API cambia, TypeScript avisa.
import createClient from 'openapi-fetch'
import type { components, paths } from './schema'

export type Schemas = components['schemas']

// ponytail: clave fija de la demo local (la misma que usa la API por defecto); sin login real.
export const API_KEY: string = import.meta.env.VITE_API_KEY ?? 'demo-key'

export const api = createClient<paths>({ baseUrl: '', headers: { 'X-API-Key': API_KEY } })

/** Error de la API con el formato {request_id, error, detail}, o de conexión (status 0). */
export class ApiError extends Error {
  status: number
  code: string
  detail: unknown
  requestId: string | null

  constructor(status: number, code: string, detail: unknown, requestId: string | null) {
    super(describe(detail))
    this.status = status
    this.code = code
    this.detail = detail
    this.requestId = requestId
  }
}

const OFFLINE = 'No se pudo contactar la API local. ¿Está corriendo uvicorn en el puerto 8000?'

/** Convierte la respuesta de openapi-fetch en datos o en ApiError, conservando el request_id. */
export async function unwrap<T>(call: Promise<{ data?: T; error?: unknown; response: Response }>): Promise<T> {
  let r
  try {
    r = await call
  } catch {
    throw new ApiError(0, 'sin_conexion', OFFLINE, null)
  }
  if (r.response.ok && r.data !== undefined) return r.data
  const body = (r.error ?? {}) as Partial<Schemas['ErrorResponse']>
  if (!body.error && r.response.status >= 500) throw new ApiError(0, 'sin_conexion', OFFLINE, null) // proxy de Vite sin API
  throw new ApiError(r.response.status, body.error ?? 'error_http', body.detail ?? r.response.statusText,
    body.request_id ?? r.response.headers.get('X-Request-Id'))
}

export function describe(detail: unknown): string {
  if (Array.isArray(detail)) return detail.map((d) => `${d.campo}: ${d.mensaje}`).join(' · ')
  return String(detail ?? '')
}
