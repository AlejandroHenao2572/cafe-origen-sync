import { useState } from 'react'
import { api, unwrap } from '../api/client'
import { useApi } from '../api/useApi'
import { ToConsole } from '../components/Guide'
import { Empty, ErrorBox, Loading } from '../components/Status'
import { cop, num, Pill, Rule, STORES, time } from '../ui'

type StatusFilter = 'aceptada' | 'duplicada' | 'conflicto' | ''

export default function Operations({ store, setStore }: { store: string; setStore: (s: string) => void }) {
  const [status, setStatus] = useState<StatusFilter>('')
  const [rule, setRule] = useState('')
  const [selected, setSelected] = useState<string | null>(null)

  const ops = useApi(() => unwrap(api.GET('/v1/operations', {
    params: { query: { store_id: store || undefined, status: status || undefined, rule: rule || undefined, limit: 300 } },
  })), [store, status, rule])

  return (
    <div className="grid-detail">
      <section className="card">
        <div className="card-head">
          <h2>Operaciones conciliadas</h2>
          <div className="filters">
            <select value={store} onChange={(e) => setStore(e.target.value)} aria-label="Tienda">
              <option value="">Todas las tiendas</option>
              {STORES.map((s) => <option key={s}>{s}</option>)}
            </select>
            <select value={status} onChange={(e) => setStatus(e.target.value as StatusFilter)} aria-label="Estado">
              <option value="">Todos los estados</option>
              <option value="aceptada">aceptada</option>
              <option value="conflicto">conflicto</option>
            </select>
            <select value={rule} onChange={(e) => setRule(e.target.value)} aria-label="Regla">
              <option value="">Todas las reglas</option>
              {['OK', 'R4', 'R5', 'R6'].map((r) => <option key={r}>{r}</option>)}
            </select>
          </div>
        </div>
        {ops.error && <ErrorBox error={ops.error} onRetry={ops.reload} />}
        {!ops.data && !ops.error && <Loading />}
        {ops.data && ops.data.total === 0 && (store || status || rule
          ? <Empty title="No hay operaciones con estos filtros">Pruebe quitando filtros.</Empty>
          : <Empty title="Aún no hay operaciones"><ToConsole /></Empty>)}
        {ops.data && ops.data.total > 0 && (
          <>
            <p className="muted">Mostrando {num(ops.data.items.length)} de {num(ops.data.total)} · más recientes primero</p>
            <div className="scroll">
              <table>
                <thead><tr><th>Tienda</th><th>Seq</th><th>Hora caja</th><th>Política</th><th>Conexión</th><th>Estado</th><th>Regla</th></tr></thead>
                <tbody>
                  {ops.data.items.map((o) => (
                    <tr key={o.op_id} onClick={() => setSelected(o.op_id)}
                      className={`clickable ${selected === o.op_id ? 'selected' : ''} ${o.status === 'conflicto' ? 'row-warn' : ''}`}>
                      <td>{o.store_id}</td><td>{o.seq}</td><td>{o.ts_local.replace('T', ' ')}</td>
                      <td>{String(o.payload.policy_applied ?? '—')}</td><td>{String(o.payload.connectivity)}</td>
                      <td><Pill status={o.status} /></td><td><Rule rule={o.rule} /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </section>
      <OperationDetail opId={selected} />
    </div>
  )
}

/** Detalle consultado al endpoint de detalle: muestra la explicación y la trazabilidad de la operación. */
function OperationDetail({ opId }: { opId: string | null }) {
  const op = useApi(() => (opId ? unwrap(api.GET('/v1/operations/{op_id}', { params: { path: { op_id: opId } } }))
    : Promise.resolve(null)), [opId])

  return (
    <section className="card detail">
      <h2>Detalle</h2>
      {!opId && <Empty title="Seleccione una operación">Verá por qué se clasificó así y de dónde sale la regla.</Empty>}
      {opId && op.error && <ErrorBox error={op.error} onRetry={op.reload} />}
      {opId && !op.data && !op.error && <Loading />}
      {op.data && (
        <dl>
          <dt>Estado</dt><dd><Pill status={op.data.status} /> <Rule rule={op.data.rule} /></dd>
          <dt>Motivo</dt><dd>{op.data.reason.split(' | ').map((r) => <p key={r}>{r}</p>)}</dd>
          <dt>Fuente</dt><dd>{op.data.source}</dd>
          <dt>Tienda · seq</dt><dd>{op.data.store_id} · {op.data.seq}</dd>
          <dt>Monto</dt><dd>{cop(Number(op.data.payload.amount))}</dd>
          <dt>Política aplicada</dt><dd>{String(op.data.payload.policy_applied ?? 'Ninguna')} · hash <code>{String(op.data.payload.policy_hash ?? '—')}</code></dd>
          <dt>Conexión · cliente verificado</dt><dd>{String(op.data.payload.connectivity)} · {op.data.payload.customer_verified ? 'sí' : 'no'}</dd>
          <dt>op_id</dt><dd><code>{op.data.op_id}</code></dd>
          <dt>Registrada por (request_id)</dt><dd><code>{op.data.sync_request_id}</code></dd>
          <dt>Recibida</dt><dd>{time(op.data.received_at)}</dd>
          <dt>Consulta (request_id)</dt><dd><code>{op.data.request_id}</code></dd>
        </dl>
      )}
    </section>
  )
}
