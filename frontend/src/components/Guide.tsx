// Mensajes de guía para la demo: qué falta y cómo resolverlo, sin tener que leer el README.
import { loadFullDemo, useScenarios } from '../scenarios'

const START = 'env CAFE_DEMO=1 uvicorn app:app --reload'

export function OfflineBanner() {
  return (
    <div className="banner bad" role="alert">
      <strong>No hay conexión con la API local.</strong>
      <span>Inicie el servidor en la carpeta <code>cafe-origen-sync</code>: <code>{START}</code>. La página se reconecta sola.</span>
    </div>
  )
}

export function DemoOffBanner() {
  return (
    <div className="banner warn" role="status">
      <strong>Modo demo desactivado.</strong>
      <span>Los escenarios y el reinicio usan <code>/v1/demo</code>, que solo existe si la API arranca con <code>CAFE_DEMO=1</code>.
        Reinicie con: <code>{START}</code></span>
    </div>
  )
}

export function FullDemoButton({ demo }: { demo: boolean }) {
  const { busy, fullDemo } = useScenarios()
  return (
    <button onClick={loadFullDemo} disabled={!demo || !!busy || fullDemo}>
      {fullDemo ? 'Cargando demo…' : 'Cargar demo completa'}
    </button>
  )
}

export function GettingStarted({ demo }: { demo: boolean }) {
  return (
    <section className="card start">
      <h2>Primeros pasos</h2>
      <p className="muted">La base está vacía. Esta interfaz consume la API real: todo lo que verá lo calcula el servidor.</p>
      <ol>
        <li><strong>Demo completa:</strong> reinicia la base y ejecuta lote válido, lote con conflictos, reenvío (INC-03), corte de 4 h y venta retenida.</li>
        <li><strong>Paso a paso:</strong> en <a href="#consola">Consola</a> o en <a href="#flujo">Flujo</a>, ejecute un escenario a la vez y vea la respuesta.</li>
        <li><strong>Revise:</strong> anomalías aquí, detalle en <a href="#operaciones">Operaciones</a> y decisiones en <a href="#revision">Revisión</a>.</li>
      </ol>
      {demo ? <FullDemoButton demo={demo} /> : <DemoOffBanner />}
    </section>
  )
}

export const ToConsole = () => <>Ejecute un escenario en la <a href="#consola">Consola</a> o pulse «Cargar demo completa» en el Dashboard.</>
