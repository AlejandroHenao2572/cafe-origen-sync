import { DemoOffBanner } from '../components/Guide'
import { ErrorBox } from '../components/Status'
import { clearRuns, resetDemo, runScenario, scenarios, setParams, useScenarios, type Run } from '../scenarios'
import { num, Pill, ranges, Rule } from '../ui'

export function ScenarioButtons({ demo, compact = false }: { demo: boolean; compact?: boolean }) {
  const { busy, fullDemo, last, store, n } = useScenarios()
  return (
    <div className={compact ? 'scenarios compact' : 'scenarios'}>
      {scenarios(store, n).map((s) => (
        <button key={s.key} className="scenario" onClick={() => runScenario(s)} disabled={!demo || !!busy || fullDemo || (s.needsLast && !last)}
          title={s.why}>
          <strong>{s.label}</strong>
          {!compact && <span>{s.why}</span>}
        </button>
      ))}
    </div>
  )
}

export default function Console({ demo }: { demo: boolean }) {
  const { runs, busy, fullDemo, store, n } = useScenarios()
  return (
    <div className="grid-console">
      <section className="card">
        <h2>Escenarios</h2>
        {!demo && <DemoOffBanner />}
        <div className="filters">
          <label>Tienda <input value={store} onChange={(e) => setParams({ store: e.target.value.toUpperCase() })} size={4} /></label>
          <label>Ventas <input type="number" min={10} max={5000} value={n} onChange={(e) => setParams({ n: Number(e.target.value) })} /></label>
        </div>
        <ScenarioButtons demo={demo} />
        <button className="ghost" onClick={resetDemo} disabled={!demo || !!busy || fullDemo}>Reiniciar base de datos</button>
      </section>

      <section className="card">
        <div className="card-head">
          <h2>Resultados</h2>
          {busy && <span className="muted">Ejecutando…</span>}
          {runs.length > 0 && <button className="ghost" onClick={clearRuns}>Limpiar</button>}
        </div>
        {runs.length === 0 && <p className="muted">Ejecute un escenario: aquí verá la respuesta real de POST /v1/sync, con su request_id, tiempo y resultado por operación.</p>}
        {runs.map((r) => <RunCard key={r.id} run={r} />)}
      </section>
    </div>
  )
}

export function RunCard({ run }: { run: Run }) {
  const d = run.data
  return (
    <article className={`run ${run.error ? 'failed' : ''}`}>
      <header>
        <strong>{run.label}</strong>
        {run.ops > 0 && <span className="muted">{num(run.ops)} operaciones · {run.ms.toFixed(0)} ms</span>}
      </header>
      {run.reset && <p className="muted">Base vacía. Puede repetir la demo desde cero.</p>}
      {run.error && <ErrorBox error={run.error} />}
      {d && (
        <>
          <p className="muted">POST /v1/sync · 200 · request_id <code>{d.request_id}</code></p>
          <div className="summary">
            <span className="pill aceptada">aceptadas {d.summary.aceptada}</span>
            <span className="pill duplicada">duplicadas {d.summary.duplicada}</span>
            <span className="pill conflicto">conflictos {d.summary.conflicto}</span>
            <span className={`pill ${d.summary.faltante.length ? 'faltante' : ''}`}>
              {d.summary.faltante.length ? `falta el seq ${ranges(d.summary.faltante)}` : 'sin faltantes'}
            </span>
          </div>
          <details open={d.results.length <= 10}>
            <summary>Resultado por operación ({d.results.length})</summary>
            <div className="scroll">
              <table>
                <thead><tr><th>Seq</th><th>Estado</th><th>Regla</th><th>Motivo</th><th>Fuente</th></tr></thead>
                <tbody>
                  {[...d.results].sort((a, b) => Number(a.status === 'aceptada') - Number(b.status === 'aceptada') || a.seq - b.seq)
                    .slice(0, 50).map((x) => (
                      <tr key={x.op_id + x.seq} className={x.status === 'conflicto' ? 'row-warn' : ''}>
                        <td>{x.seq}</td><td><Pill status={x.status} /></td><td><Rule rule={x.rule} /></td>
                        <td>{x.reason}{x.original_status && <em> (original: {x.original_status})</em>}</td><td>{x.source}</td>
                      </tr>
                    ))}
                </tbody>
              </table>
              {d.results.length > 50 && <p className="muted">Se muestran los 50 primeros (conflictos primero).</p>}
            </div>
          </details>
        </>
      )}
    </article>
  )
}
