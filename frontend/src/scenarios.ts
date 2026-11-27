// Escenarios de demo y su historial, compartidos por la Consola y el Flujo (estado mínimo sin librerías).
import createClient from 'openapi-fetch'
import { useSyncExternalStore } from 'react'
import { api, ApiError, unwrap, type Schemas } from './api/client'
import type { paths } from './api/schema'
import { notifyChanged } from './api/useApi'

export type Batch = Schemas['SyncBatch']
type Fixture = 'valido' | 'conflicto' | 'invalido' | 'corte' | 'corte-tardia'
export type Run = { id: number; label: string; ops: number; ms: number; data?: Schemas['SyncResponse']; reset?: boolean; error?: ApiError }

type State = { runs: Run[]; busy: string | null; fullDemo: boolean; last: Batch | null; store: string; n: number }
let state: State = { runs: [], busy: null, fullDemo: false, last: null, store: 'T07', n: 500 }
const subs = new Set<() => void>()
const set = (patch: Partial<State>) => {
  state = { ...state, ...patch }
  subs.forEach((f) => f())
}
export const setParams = (p: Partial<Pick<State, 'store' | 'n'>>) => set(p)
export const clearRuns = () => set({ runs: [] })
export const useScenarios = () => useSyncExternalStore((f) => (subs.add(f), () => subs.delete(f)), () => state)

const noKey = createClient<paths>({ baseUrl: '' }) // para demostrar el rechazo sin clave (Q2)
let seq = 0

async function fixture(name: Fixture): Promise<Batch> {
  const f = await unwrap(api.GET('/v1/demo/fixtures/{name}', { params: { path: { name }, query: { store: state.store, n: state.n } } }))
  return f as unknown as Batch // se envía tal cual: el lote inválido lo rechaza la API, no el cliente
}

export type Scenario = { key: string; label: string; why: string; build: () => Promise<Batch>; noKey?: boolean; needsLast?: boolean }

export const scenarios = (store: string, n: number): Scenario[] => [
  { key: 'valido', label: '1 · Lote válido', why: 'T04 vende offline respetando CO-01: todo se acepta con su fuente.', build: () => fixture('valido') },
  { key: 'conflicto', label: '2 · Lote con conflictos', why: 'T01 del 12 al 16-mar: POL-02 antes de su vigencia (T001), POL-02 sin verificar, hash viejo y un seq perdido.', build: () => fixture('conflicto') },
  { key: 'invalido', label: '3 · Entrada inválida', why: 'Esquema roto: la API responde 422 con los campos y no guarda nada.', build: () => fixture('invalido') },
  { key: 'reenvio', label: '4 · Reenviar último lote', why: 'INC-03: la confirmación se perdió y la caja reenvía. Nada se duplica.', build: async () => state.last!, needsLast: true },
  { key: 'corte', label: `5 · Corte de 4 h (${store}, ${n} ventas)`, why: 'Una tienda reconecta tras 4 h. Una venta queda retenida en la caja (faltante).', build: () => fixture('corte') },
  { key: 'tardia', label: '6 · Llega la venta retenida', why: 'El lote posterior trae el consecutivo que faltaba y el hueco se cierra.', build: () => fixture('corte-tardia') },
  { key: 'sinclave', label: '7 · Sin clave de API', why: 'Q2 seguridad: 401 y nada se guarda.', build: () => fixture('valido'), noKey: true },
  { key: 't77', label: '8 · Tienda no registrada', why: 'Q2 seguridad: T77 no existe entre las 65 tiendas → 403.', build: async () => ({ ...(await fixture('valido')), store_id: 'T77' }) },
]

export async function runScenario(s: Scenario) {
  set({ busy: s.label })
  const run: Run = { id: ++seq, label: s.label.replace(/^\d · /, ''), ops: 0, ms: 0 }
  let sent: Batch | null = null
  try {
    sent = await s.build()
    run.ops = Array.isArray(sent.operations) ? sent.operations.length : 0
    const t0 = performance.now()
    try {
      run.data = await unwrap((s.noKey ? noKey : api).POST('/v1/sync', { body: sent }))
    } finally {
      run.ms = performance.now() - t0
    }
  } catch (e) {
    run.error = e as ApiError
  }
  set({ runs: [run, ...state.runs], busy: null, last: run.data && sent ? sent : state.last })
  notifyChanged()
}

export async function resetDemo() {
  set({ busy: 'reset' })
  const run: Run = { id: ++seq, label: 'Reiniciar base de datos', ops: 0, ms: 0 }
  try {
    await unwrap(api.POST('/v1/demo/reset'))
    run.reset = true
  } catch (e) {
    run.error = e as ApiError
  }
  set({ runs: [run, ...state.runs], busy: null, last: run.reset ? null : state.last })
  notifyChanged()
}

/** Deja todas las vistas con datos en un clic: reinicia y ejecuta los escenarios principales en orden. */
export async function loadFullDemo() {
  const all = scenarios(state.store, state.n)
  const pick = (k: string) => all.find((s) => s.key === k)!
  set({ fullDemo: true })
  try {
    await resetDemo()
    if (!state.runs[0]?.reset) return // sin modo demo no tiene sentido seguir: el error ya quedó en el historial
    for (const k of ['valido', 'conflicto', 'reenvio', 'corte', 'tardia']) await runScenario(pick(k))
  } finally {
    set({ fullDemo: false })
  }
}
