import { Background, Controls, Handle, Position, ReactFlow, type Edge, type Node, type NodeProps } from '@xyflow/react'
import '@xyflow/react/style.css'
import { useMemo, useState } from 'react'
import { api, unwrap, type Schemas } from '../api/client'
import { useApi } from '../api/useApi'
import { DemoOffBanner } from '../components/Guide'
import { ErrorBox } from '../components/Status'
import { useScenarios, type Run } from '../scenarios'
import { num, Pill, Rule, RULES } from '../ui'
import { ScenarioButtons } from './Console'

type Tone = 'idle' | 'ok' | 'info' | 'warn' | 'bad'
type Data = { title: string; sub: string; count?: number | string; tone: Tone; designed?: boolean }
type FlowNode = Node<Data, 'step'>

function Step({ data, selected }: NodeProps<FlowNode>) {
  return (
    <div className={`step ${data.tone} ${data.designed ? 'designed' : ''} ${selected ? 'sel' : ''}`}>
      <Handle type="target" position={Position.Left} />
      <strong>{data.title}</strong>
      <span>{data.sub}</span>
      {data.count !== undefined && <b className="count">{typeof data.count === 'number' ? num(data.count) : data.count}</b>}
      <Handle type="source" position={Position.Right} />
    </div>
  )
}
const nodeTypes = { step: Step }
const NODE_W = 180
const NODE_H = 56

// Qué explica cada nodo y de dónde sale (panel lateral).
const INFO: Record<string, { what: string; evidence: string; rule?: string }> = {
  pol: { what: 'Única fuente de las reglas, con versión y hash. POS y app reciben el mismo paquete.', evidence: 'E04 (sin dueño de políticas), E07' },
  pos: { what: 'Sin conexión la caja sigue vendiendo y anota cada venta con op_id, seq, regla y hash. Aplica CO-01.', evidence: 'Variación B, E06' },
  api: { what: 'Valida clave, tienda registrada y esquema antes de tocar la base. Responde 401, 403 o 422 con request_id.', evidence: 'Escenario Q2' },
  rec: { what: 'Aplica R1–R6 a cada operación dentro de una transacción: todo el lote o nada.', evidence: 'Escenario Q3' },
  ok: { what: 'Cumple vigencia, versión y verificación. Se registra.', evidence: 'E07', rule: 'OK' },
  r1: { what: 'Mismo op_id y contenido: el reenvío se confirma sin registrarse de nuevo.', evidence: 'INC-03', rule: 'R1' },
  r3: { what: 'Hueco en el consecutivo de la tienda: posible venta perdida. Se cierra cuando llega.', evidence: 'Variación B', rule: 'R3' },
  r2: { what: 'op_id o consecutivo reutilizado con otro contenido: no se sobrescribe el original.', evidence: 'Integridad', rule: 'R2' },
  r4: { what: 'La política no estaba vigente en la fecha de la venta.', evidence: 'E07; T001–T003', rule: 'R4' },
  r5: { what: 'POL-02 aplicada sin verificar al cliente: CO-01 manda aplicar POL-01.', evidence: 'E06, E09', rule: 'R5' },
  r6: { what: 'La caja tenía una versión vieja de la política (hash distinto).', evidence: 'INC-01', rule: 'R6' },
  db: { what: 'UNIQUE(op_id) y UNIQUE(tienda, seq): la base impide duplicar.', evidence: 'INC-03' },
  queue: { what: 'Los conflictos esperan a una persona. El sistema solo recomienda.', evidence: 'E09' },
  human: { what: 'Analista de Operaciones decide compensar, no compensar o escalar, y queda registrado.', evidence: 'E09, informe §4.3' },
  crm: { what: 'La decisión se registra como caso en el CRM (diseñado, no implementado).', evidence: 'E04' },
  erp: { what: 'Ventas conciliadas al ERP en el cierre diario (diseñado, no implementado).', evidence: 'E04' },
}

type View = { c: Record<string, number>; apiError?: string }

function fromRun(run: Run): View {
  if (run.error) return { c: { pos: run.ops }, apiError: run.error.status ? `${run.error.status}` : 'sin conexión' }
  const d = run.data
  if (!d) return { c: {} }
  const c: Record<string, number> = { pos: run.ops, api: run.ops, rec: d.results.length, ok: d.summary.aceptada, r1: d.summary.duplicada,
    r3: d.summary.faltante.reduce((a, [x, y]) => a + y - x + 1, 0), queue: d.summary.conflicto, db: d.summary.aceptada }
  for (const r of d.results) if (r.status === 'conflicto') for (const p of r.rule.split('+')) c[p.toLowerCase()] = (c[p.toLowerCase()] ?? 0) + 1
  return { c }
}

function fromStats(s: Schemas['Stats']): View {
  const c: Record<string, number> = { api: s.lotes, rec: s.operaciones + s.duplicados_interceptados, ok: s.por_estado.aceptada ?? 0,
    r1: s.duplicados_interceptados, r3: s.kpis.i3_faltantes_abiertos, queue: s.revision_pendiente, db: s.operaciones, human: s.revision_resuelta }
  for (const [r, n] of Object.entries(s.conflictos_por_regla)) c[r.toLowerCase()] = n
  return { c }
}

const TONE: Record<string, Tone> = { ok: 'ok', r1: 'info', r3: 'bad', r2: 'warn', r4: 'warn', r5: 'warn', r6: 'warn', queue: 'warn' }

function build({ c, apiError }: View, human: Schemas['Stats'] | undefined): { nodes: FlowNode[]; edges: Edge[] } {
  const n = (id: string, x: number, y: number, title: string, sub: string, extra: Partial<Data> = {}): FlowNode => {
    const count = c[id] || undefined // los ceros no se muestran: solo resalta lo que tuvo actividad
    const tone: Tone = count ? TONE[id] ?? 'ok' : 'idle'
    // Tamaño fijo: React Flow oculta los nodos sin dimensiones, y al volver a la pestaña no los vuelve a medir.
    return { id, type: 'step', position: { x, y }, width: NODE_W, height: NODE_H, data: { title, sub, count, tone, ...extra } }
  }
  const nodes = [
    n('pol', 0, 220, 'Registro de políticas', 'POL-01 · POL-02 · CO-01', { tone: 'ok' }),
    n('pos', 210, 220, 'Caja POS', 'diario local offline'),
    n('api', 420, 220, 'POST /v1/sync', 'clave · tienda · esquema',
      apiError ? { tone: 'bad', count: apiError } : {}),
    n('rec', 630, 220, 'Conciliación', 'R1–R6 · lote atómico'),
    n('ok', 870, 0, 'Aceptada', RULES.OK.split(':')[0]),
    n('r1', 870, 80, 'R1 · Duplicada', 'reenvío ignorado'),
    n('r3', 870, 160, 'R3 · Faltante', 'posible venta perdida'),
    n('r2', 870, 240, 'R2 · Clave reutilizada', 'no sobrescribe'),
    n('r4', 870, 320, 'R4 · No vigente', 'fecha fuera de vigencia'),
    n('r5', 870, 400, 'R5 · Sin verificar', 'viola CO-01'),
    n('r6', 870, 480, 'R6 · Versión vieja', 'hash distinto'),
    n('db', 1100, 40, 'Base de operaciones', 'UNIQUE op_id · tienda+seq'),
    n('erp', 1330, 40, 'ERP', 'cierre diario', { designed: true }),
    n('queue', 1100, 360, 'Cola de revisión', 'recomendación'),
    n('human', 1330, 360, 'Decisión humana', human ? `${human.revision_resuelta} resueltas · ${human.revision_pendiente} pendientes` : 'E09',
      { count: human?.revision_resuelta || undefined, tone: human?.revision_resuelta ? 'ok' : 'idle' }),
    n('crm', 1560, 360, 'CRM', 'caso registrado', { designed: true }),
  ]
  const e = (s: string, t: string, label?: string, dashed = false): Edge => {
    const failed = t === 'api' && !!apiError // el lote fue rechazado en la entrada (401, 403 o 422)
    const active = failed || !!c[t]
    const tone = failed ? 'bad' : TONE[t] ?? 'ok'
    return { id: `${s}-${t}`, source: s, target: t, label, animated: active,
      className: active ? `edge-${tone}` : 'edge-idle', style: dashed ? { strokeDasharray: '5 4' } : undefined }
  }
  const edges = [
    e('pol', 'pos', 'paquete + hash'), e('pos', 'api', 'lote'), e('api', 'rec'),
    ...['ok', 'r1', 'r3', 'r2', 'r4', 'r5', 'r6'].map((t) => e('rec', t)),
    e('ok', 'db'), ...['r2', 'r4', 'r5', 'r6'].map((t) => e(t, 'queue')),
    e('queue', 'human'), e('db', 'erp', undefined, true), e('human', 'crm', undefined, true),
  ]
  return { nodes, edges }
}

export default function Flow({ demo }: { demo: boolean }) {
  const { runs, busy } = useScenarios()
  const [mode, setMode] = useState<'last' | 'total'>('last')
  const [sel, setSel] = useState<string | null>('rec')
  const stats = useApi(() => unwrap(api.GET('/v1/stats')), [], 5000)
  const run = runs[0]?.reset ? undefined : runs[0] // tras reiniciar, el diagrama arranca vacío

  const counts = useMemo(() => (mode === 'last' ? (run ? fromRun(run) : { c: {} }) : stats.data ? fromStats(stats.data) : { c: {} }), [mode, run, stats.data])
  const { nodes, edges } = useMemo(() => build(counts, stats.data), [counts, stats.data])
  const info = sel ? INFO[sel] : null
  const examples = mode === 'last' && info?.rule && run?.data
    ? run.data.results.filter((r) => r.rule.split('+').includes(info.rule!)).slice(0, 4) : []

  return (
    <>
      <section className="card">
        <div className="card-head">
          <h2>Flujo de la solución</h2>
          <div className="filters">
            <div className="segmented" role="group" aria-label="Datos del diagrama">
              <button className={mode === 'last' ? '' : 'ghost'} onClick={() => setMode('last')}>Último lote</button>
              <button className={mode === 'total' ? '' : 'ghost'} onClick={() => setMode('total')}>Acumulado</button>
            </div>
            {busy && <span className="muted">Ejecutando…</span>}
          </div>
        </div>
        {!demo && <DemoOffBanner />}
        <ScenarioButtons demo={demo} compact />
        {mode === 'last' && !run && <p className="muted">Ejecute un escenario para ver por dónde pasan las operaciones. Sin datos, todos los pasos quedan en gris.</p>}
        {mode === 'last' && run && <p className="muted">Mostrando: <strong>{run.label}</strong>{run.data && <> · request_id <code>{run.data.request_id}</code></>}</p>}
        {mode === 'last' && run?.error && <ErrorBox error={run.error} />}
        {stats.error && mode === 'total' && <ErrorBox error={stats.error} onRetry={stats.reload} />}
        <div className="flow-wrap">
          <div className="flow">
            <ReactFlow nodes={nodes} edges={edges} nodeTypes={nodeTypes} fitView minZoom={0.3}
              nodesDraggable={false} nodesConnectable={false} onNodeClick={(_, nd) => setSel(nd.id)}>
              <Background gap={24} />
              <Controls showInteractive={false} />
            </ReactFlow>
          </div>
          <aside className="flow-info">
            {info ? (
              <>
                <h3>{nodes.find((x) => x.id === sel)?.data.title}</h3>
                <p>{info.what}</p>
                <p className="muted">Evidencia: {info.evidence}</p>
                {info.rule && info.rule !== 'OK' && <p><Rule rule={info.rule} /> {RULES[info.rule]}</p>}
                {examples.map((x) => (
                  <div key={x.op_id + x.seq} className="example"><Pill status={x.status} /> seq {x.seq}: {x.reason}</div>
                ))}
              </>
            ) : <p className="muted">Haga clic en un paso del diagrama para ver qué hace y su evidencia.</p>}
          </aside>
        </div>
        <p className="legend">
          <span className="dot ok" /> aceptado <span className="dot info" /> duplicado bloqueado <span className="dot warn" /> conflicto
          <span className="dot bad" /> faltante o rechazo <span className="dot idle" /> sin actividad · borde punteado = diseñado, no implementado
        </p>
      </section>
    </>
  )
}
