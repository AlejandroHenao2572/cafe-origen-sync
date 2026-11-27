// Utilidades de presentación. Solo etiquetas y formato: la clasificación la hace la API.
import type { ReactNode } from 'react'

export const RULES: Record<string, string> = {
  OK: 'Aceptada: cumple vigencia, versión y verificación',
  R1: 'Duplicado: mismo op_id y contenido (INC-03)',
  R2: 'Clave o consecutivo reutilizado',
  R3: 'Consecutivo faltante: posible venta perdida',
  R4: 'Política no vigente en la fecha (E07)',
  R5: 'POL-02 sin verificar cliente: viola CO-01 (E06, E09)',
  R6: 'Versión de política desactualizada (INC-01)',
}

export const STORES = Array.from({ length: 65 }, (_, i) => `T${String(i + 1).padStart(2, '0')}`)

export const pct = (x: number) => `${(x * 100).toFixed(1)} %`
export const num = (x: number) => x.toLocaleString('es-CO')
export const cop = (x: number) => `$${x.toLocaleString('es-CO')}`
export const time = (iso: string | null | undefined) =>
  iso ? new Date(iso).toLocaleString('es-CO', { dateStyle: 'short', timeStyle: 'medium' }) : '—'
export const ranges = (r: number[][]) => (r.length ? r.map(([a, b]) => (a === b ? `${a}` : `${a}–${b}`)).join(', ') : '—')

export function Pill({ status }: { status: string }) {
  return <span className={`pill ${status}`}>{status}</span>
}

export function Rule({ rule }: { rule: string }) {
  return (
    <span className="rules">
      {rule.split('+').map((r) => (
        <abbr key={r} title={RULES[r] ?? r} className={`rule ${r === 'OK' ? 'ok' : ''}`}>{r}</abbr>
      ))}
    </span>
  )
}

export function Tile({ label, value, hint, tone }: { label: string; value: ReactNode; hint?: ReactNode; tone?: 'ok' | 'warn' | 'bad' | 'info' }) {
  return (
    <div className={`tile ${tone ?? ''}`}>
      <span className="tile-label">{label}</span>
      <strong className="tile-value">{value}</strong>
      {hint && <span className="tile-hint">{hint}</span>}
    </div>
  )
}
