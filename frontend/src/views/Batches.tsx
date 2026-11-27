import { api, unwrap } from '../api/client'
import { useApi } from '../api/useApi'
import { ToConsole } from '../components/Guide'
import { Empty, ErrorBox, Loading } from '../components/Status'
import { num, ranges, time } from '../ui'

export default function Batches() {
  const b = useApi(() => unwrap(api.GET('/v1/batches', { params: { query: { limit: 200 } } })))

  return (
    <section className="card">
      <h2>Lotes recibidos</h2>
      <p className="muted">Cada intento de sincronización queda registrado con su request_id, incluso los reenvíos.</p>
      {b.error && <ErrorBox error={b.error} onRetry={b.reload} />}
      {!b.data && !b.error && <Loading />}
      {b.data?.items.length === 0 && <Empty title="Aún no se ha recibido ningún lote"><ToConsole /></Empty>}
      {!!b.data?.items.length && (
        <table>
          <thead><tr><th>Recibido</th><th>Tienda</th><th>batch_id</th><th>request_id</th><th>Aceptadas</th><th>Duplicadas</th><th>Conflictos</th><th>Faltantes tras el lote</th></tr></thead>
          <tbody>
            {b.data.items.map((x) => (
              <tr key={x.request_id} className={x.summary.faltante.length ? 'row-bad' : x.summary.conflicto ? 'row-warn' : ''}>
                <td>{time(x.received_at)}</td><td>{x.store_id}</td><td>{x.batch_id}</td><td><code>{x.request_id.slice(0, 8)}</code></td>
                <td>{num(x.summary.aceptada)}</td><td>{num(x.summary.duplicada)}</td><td>{num(x.summary.conflicto)}</td>
                <td>{ranges(x.summary.faltante)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  )
}
