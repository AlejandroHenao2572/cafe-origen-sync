import { useEffect, useState } from 'react'
import { api, unwrap } from './api/client'
import { useApi } from './api/useApi'
import { OfflineBanner } from './components/Guide'
import Batches from './views/Batches'
import Console from './views/Console'
import Dashboard from './views/Dashboard'
import Flow from './views/Flow'
import Operations from './views/Operations'
import Review from './views/Review'

const TABS = { dashboard: 'Dashboard', flujo: 'Flujo', consola: 'Consola', operaciones: 'Operaciones', lotes: 'Lotes', revision: 'Revisión' } as const
type Tab = keyof typeof TABS

const fromHash = (): Tab => {
  const h = location.hash.slice(1)
  return h in TABS ? (h as Tab) : 'dashboard'
}

type Health = { status: string; demo: boolean }

function ConnectionBadge({ health, offline }: { health?: Health; offline: boolean }) {
  if (offline) return <span className="badge bad">API desconectada</span>
  if (!health) return <span className="badge">Conectando…</span>
  return <span className="badge ok">API en línea{health.demo ? ' · modo demo' : ' · sin modo demo'}</span>
}

export default function App() {
  const [tab, setTab] = useState<Tab>(fromHash)
  const [store, setStore] = useState('')
  const health = useApi(() => unwrap(api.GET('/health')) as Promise<Health>, [], 5000)
  const offline = !!health.error
  const demo = !offline && !!health.data?.demo

  useEffect(() => {
    const onHash = () => setTab(fromHash())
    window.addEventListener('hashchange', onHash)
    return () => window.removeEventListener('hashchange', onHash)
  }, [])

  return (
    <>
      <header>
        <div>
          <h1>Café Origen · Sincronización offline</h1>
          <p className="muted">David Alejandro Patacón Henao · Variación B (Operación)</p>
        </div>
        <ConnectionBadge health={health.data} offline={offline} />
      </header>
      <nav>
        {(Object.keys(TABS) as Tab[]).map((t) => (
          <a key={t} href={`#${t}`} className={tab === t ? 'active' : ''}>{TABS[t]}</a>
        ))}
      </nav>
      <main>
        {offline && <OfflineBanner />}
        {tab === 'dashboard' && <Dashboard demo={demo} onStore={(s) => { setStore(s); location.hash = 'operaciones' }} />}
        {tab === 'flujo' && <Flow demo={demo} />}
        {tab === 'consola' && <Console demo={demo} />}
        {tab === 'operaciones' && <Operations store={store} setStore={setStore} />}
        {tab === 'lotes' && <Batches />}
        {tab === 'revision' && <Review />}
      </main>
    </>
  )
}
