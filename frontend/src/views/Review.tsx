import { useState } from 'react'
import { api, ApiError, unwrap, type Schemas } from '../api/client'
import { notifyChanged, useApi } from '../api/useApi'
import { ToConsole } from '../components/Guide'
import { Empty, ErrorBox, Loading } from '../components/Status'
import { cop, Rule, time } from '../ui'

type Estado = 'pendiente' | 'resuelto' | 'todos'
type Decision = Schemas['ReviewDecision']['decision']

export default function Review() {
  const [estado, setEstado] = useState<Estado>('pendiente')
  const q = useApi(() => unwrap(api.GET('/v1/review-queue', { params: { query: { estado } } })), [estado])

  return (
    <section className="card">
      <div className="card-head">
        <h2>Revisión humana de conflictos</h2>
        <select value={estado} onChange={(e) => setEstado(e.target.value as Estado)} aria-label="Estado">
          <option value="pendiente">Pendientes</option>
          <option value="resuelto">Resueltos</option>
          <option value="todos">Todos</option>
        </select>
      </div>
      <p className="note">
        El sistema <strong>recomienda</strong> (clasifica y explica). La <strong>acción</strong>, compensar o no al
        cliente, la decide y registra una persona (E09). Aquí solo queda el registro de quién decidió y por qué.
      </p>
      {q.error && <ErrorBox error={q.error} onRetry={q.reload} />}
      {!q.data && !q.error && <Loading />}
      {q.data?.items.length === 0 && (
        <Empty title={estado === 'pendiente' ? 'No hay conflictos pendientes' : 'Sin casos'}>
          {estado === 'pendiente' ? <>Los conflictos aparecen aquí cuando un lote los trae (escenario 2 o 5). <ToConsole /></> : null}
        </Empty>
      )}
      <div className="review-list">
        {q.data?.items.map((it) => <ReviewCard key={it.id} item={it} />)}
      </div>
    </section>
  )
}

function ReviewCard({ item }: { item: Schemas['ReviewItem'] }) {
  const [decision, setDecision] = useState<Decision>('no_compensar')
  const [note, setNote] = useState('')
  const [by, setBy] = useState('Analista de Operaciones')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<ApiError>()

  const submit = async () => {
    setBusy(true)
    try {
      await unwrap(api.PATCH('/v1/review-queue/{item_id}', {
        params: { path: { item_id: item.id } }, body: { decision, note, resolved_by: by },
      }))
      setError(undefined)
      notifyChanged()
    } catch (e) {
      setError(e as ApiError)
    } finally {
      setBusy(false)
    }
  }

  return (
    <article className={`review ${item.status}`}>
      <header>
        <strong>#{item.id} · {item.store_id} · seq {item.seq}</strong> <Rule rule={item.rule} />
        <span className="muted">{time(item.created_at)}</span>
      </header>
      {item.reason.split(' | ').map((r) => <p key={r}>{r}</p>)}
      <p className="muted">
        {String(item.payload.policy_applied ?? 'Sin promoción')} · {cop(Number(item.payload.amount))} · {String(item.payload.connectivity)}
        {' '}· request_id <code>{item.request_id.slice(0, 8)}</code>
      </p>
      {item.status === 'resuelto' ? (
        <p className="resolved">
          Decisión: <strong>{item.decision}</strong> · por {item.resolved_by} · {time(item.resolved_at)} — {item.note}
        </p>
      ) : (
        <div className="decide">
          <select value={decision} onChange={(e) => setDecision(e.target.value as Decision)} aria-label="Decisión">
            <option value="no_compensar">No compensar</option>
            <option value="compensar">Compensar</option>
            <option value="escalar">Escalar al Comité</option>
          </select>
          <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Justificación (mín. 3 caracteres)" aria-label="Nota" />
          <input value={by} onChange={(e) => setBy(e.target.value)} aria-label="Responsable" />
          <button onClick={submit} disabled={busy}>{busy ? 'Registrando…' : 'Registrar decisión'}</button>
        </div>
      )}
      {error && <ErrorBox error={error} />}
    </article>
  )
}
