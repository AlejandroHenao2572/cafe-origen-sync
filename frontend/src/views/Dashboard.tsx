import { api, unwrap } from '../api/client'
import { useApi } from '../api/useApi'
import { RuleChart, StoreChart } from '../components/Charts'
import { FullDemoButton, GettingStarted } from '../components/Guide'
import { Empty, ErrorBox, Loading } from '../components/Status'
import { num, pct, ranges, Rule, RULES, Tile, time } from '../ui'
import type { Schemas } from '../api/client'

// Metas del piloto (informe §1.7 y hoja Indicadores del Excel).
const META = { i1: 0.97, i2: 0, i3: 0 }

type Anomaly = { tone: 'bad' | 'warn' | 'info'; text: string; store?: string }

/** Lista lo que requiere atención, comparando los datos de la API con las metas del piloto. */
function anomalies(d: Schemas['Stats']): Anomaly[] {
  const out: Anomaly[] = d.tiendas.filter((t) => t.faltantes.length).map((t) => ({ tone: 'bad', store: t.store_id,
    text: `${t.store_id}: falta el seq ${ranges(t.faltantes)}. Posible venta perdida (R3): verificar en la caja.` }))
  if (d.kpis.i2_duplicados_persistidos_por_mil > META.i2) out.push({ tone: 'bad', text: 'Hay duplicados persistidos: detener el piloto (umbral del experimento).' })
  if (d.operaciones && d.kpis.i1_conciliadas_sin_intervencion < META.i1)
    out.push({ tone: 'warn', text: `I1 en ${pct(d.kpis.i1_conciliadas_sin_intervencion)}, por debajo de la meta de ${pct(META.i1)}.` })
  if (d.conflictos_por_regla.R6) out.push({ tone: 'warn', text: `${d.conflictos_por_regla.R6} ventas con una versión vieja de la política (R6, INC-01).` })
  if (d.revision_pendiente) out.push({ tone: 'warn', text: `${d.revision_pendiente} conflictos esperan decisión humana (E09).` })
  if (d.duplicados_interceptados) out.push({ tone: 'info', text: `${d.duplicados_interceptados} reenvíos bloqueados sin duplicar (R1, INC-03).` })
  return out
}

export default function Dashboard({ demo, onStore }: { demo: boolean; onStore: (store: string) => void }) {
  const s = useApi(() => unwrap(api.GET('/v1/stats')), [], 5000)
  const pol = useApi(() => unwrap(api.GET('/v1/policies')))

  if (s.error) return <ErrorBox error={s.error} onRetry={s.reload} />
  if (!s.data) return <Loading />
  const d = s.data
  const k = d.kpis

  const alerts = anomalies(d)

  return (
    <>
      {d.operaciones === 0 && d.lotes === 0 && <GettingStarted demo={demo} />}
      {d.operaciones > 0 && (
        <section className="card">
          <div className="card-head">
            <h2>Anomalías y alertas</h2>
            {demo && <FullDemoButton demo={demo} />}
          </div>
          {alerts.length === 0 ? <p className="ok-text">Sin anomalías: todo conciliado, sin faltantes ni pendientes.</p> : (
            <ul className="alerts">
              {alerts.map((a) => (
                <li key={a.text} className={a.tone}>
                  {a.store ? <button className="link" onClick={() => onStore(a.store!)}>{a.text}</button> : a.text}
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      <section className="card">
        <div className="card-head">
          <h2>Indicadores del piloto</h2>
          <span className="muted">Última sincronización: {time(d.ultima_sync)}</span>
        </div>
        {d.operaciones === 0 ? (
          <Empty title="Todavía no hay operaciones sincronizadas">
            Los indicadores I1–I3 se calculan cuando llegue el primer lote.
          </Empty>
        ) : (
          <div className="tiles">
            <Tile label="I1 · Conciliadas sin intervención" value={pct(k.i1_conciliadas_sin_intervencion)}
              hint={`meta ≥ ${pct(META.i1)}`} tone={k.i1_conciliadas_sin_intervencion >= META.i1 ? 'ok' : 'warn'} />
            <Tile label="I2 · Duplicados persistidos por 1.000" value={num(k.i2_duplicados_persistidos_por_mil)}
              hint="meta 0" tone={k.i2_duplicados_persistidos_por_mil <= META.i2 ? 'ok' : 'bad'} />
            <Tile label="I3 · Consecutivos faltantes abiertos" value={num(k.i3_faltantes_abiertos)}
              hint="meta 0 (posibles ventas perdidas)" tone={k.i3_faltantes_abiertos <= META.i3 ? 'ok' : 'bad'} />
          </div>
        )}
      </section>

      <section className="card">
        <h2>Operación</h2>
        <div className="tiles">
          <Tile label="Operaciones registradas" value={num(d.operaciones)} />
          <Tile label="Aceptadas" value={num(d.por_estado.aceptada ?? 0)} tone={d.por_estado.aceptada ? 'ok' : undefined} />
          <Tile label="En conflicto" value={num(d.por_estado.conflicto ?? 0)} tone={d.por_estado.conflicto ? 'warn' : undefined} />
          <Tile label="Duplicados interceptados" value={num(d.duplicados_interceptados)} hint="reenvíos que no se registraron (R1)" tone={d.duplicados_interceptados ? 'info' : undefined} />
          <Tile label="Lotes recibidos" value={num(d.lotes)} />
          <Tile label="Revisión humana" value={`${d.revision_pendiente} pendientes`} hint={`${d.revision_resuelta} resueltas`}
            tone={d.revision_pendiente ? 'warn' : undefined} />
        </div>
      </section>

      <div className="grid-2">
        <section className="card">
          <h2>Tiendas</h2>
          <p className="muted">Proporción de operaciones por estado (las cifras exactas, en la tabla).</p>
          {d.tiendas.length === 0 ? <Empty title="Sin tiendas con operaciones" /> : (<>
            <StoreChart stores={d.tiendas} />
            <table>
              <thead><tr><th>Tienda</th><th>Aceptadas</th><th>Conflictos</th><th>Faltantes (seq)</th></tr></thead>
              <tbody>
                {d.tiendas.map((t) => (
                  <tr key={t.store_id} className={t.faltantes.length ? 'row-bad' : t.conflicto ? 'row-warn' : ''}
                    onClick={() => onStore(t.store_id)} title="Ver operaciones de la tienda">
                    <td><button className="link">{t.store_id}</button></td>
                    <td>{num(t.aceptada)}</td><td>{num(t.conflicto)}</td><td>{ranges(t.faltantes)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </>)}
        </section>

        <section className="card">
          <h2>Conflictos por regla</h2>
          {Object.keys(d.conflictos_por_regla).length === 0 ? <Empty title="Sin conflictos" /> : (<>
            <RuleChart byRule={d.conflictos_por_regla} />
            <table>
              <thead><tr><th>Regla</th><th>Casos</th><th>Significado</th></tr></thead>
              <tbody>
                {Object.entries(d.conflictos_por_regla).map(([r, n]) => (
                  <tr key={r}><td><Rule rule={r} /></td><td>{n}</td><td>{RULES[r]}</td></tr>
                ))}
              </tbody>
            </table>
          </>)}
        </section>
      </div>

      <section className="card">
        <h2>Registro de políticas</h2>
        {pol.error && <ErrorBox error={pol.error} onRetry={pol.reload} />}
        {pol.data && (
          <>
            <table>
              <thead><tr><th>Política</th><th>Versión</th><th>Vigencia</th><th>Exige cliente activo</th><th>Hash</th><th>Fuente</th></tr></thead>
              <tbody>
                {pol.data.policies.map((p) => (
                  <tr key={p.id}>
                    <td>{p.id}</td><td>v{p.version}</td><td>{p.vigente_desde} → {p.vigente_hasta}</td>
                    <td>{p.requiere_cliente_activo ? 'Sí' : 'No'}</td><td><code>{p.hash}</code></td><td>{p.fuente}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="note"><strong>{pol.data.clausula_offline.id}</strong> ({pol.data.clausula_offline.estado}): {pol.data.clausula_offline.regla}</p>
          </>
        )}
      </section>
    </>
  )
}
