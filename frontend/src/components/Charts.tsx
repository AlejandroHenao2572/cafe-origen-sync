import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import type { Schemas } from '../api/client'
import { RULES } from '../ui'

// Los colores salen de las variables CSS para respetar el modo claro u oscuro.
const css = (name: string) => getComputedStyle(document.documentElement).getPropertyValue(name).trim()
const axis = () => ({ stroke: css('--muted'), fontSize: 12 })
const tip = () => ({ contentStyle: { background: css('--surface'), border: `1px solid ${css('--border')}`, color: css('--text') } })

export function StoreChart({ stores }: { stores: Schemas['StoreStats'][] }) {
  const data = stores.map((s) => ({ tienda: s.store_id, Aceptadas: s.aceptada, Conflictos: s.conflicto,
    'Seq faltantes': s.faltantes.reduce((a, [x, y]) => a + y - x + 1, 0) }))
  return (
    <ResponsiveContainer width="100%" height={240}>
      <BarChart data={data} stackOffset="expand" margin={{ top: 8, right: 8, left: -4, bottom: 0 }}>
        <CartesianGrid strokeDasharray="3 3" stroke={css('--border')} vertical={false} />
        <XAxis dataKey="tienda" tick={axis()} />
        <YAxis tick={axis()} tickFormatter={(v: number) => `${Math.round(v * 100)} %`} />
        <Tooltip {...tip()} />
        <Legend />
        <Bar dataKey="Aceptadas" stackId="a" fill={css('--ok')} />
        <Bar dataKey="Conflictos" stackId="a" fill={css('--warn')} />
        <Bar dataKey="Seq faltantes" stackId="a" fill={css('--bad')} />
      </BarChart>
    </ResponsiveContainer>
  )
}

export function RuleChart({ byRule }: { byRule: Record<string, number> }) {
  const data = Object.entries(byRule).map(([regla, casos]) => ({ regla, casos, significado: RULES[regla] }))
  return (
    <ResponsiveContainer width="100%" height={240}>
      <BarChart data={data} layout="vertical" margin={{ top: 8, right: 16, left: 0, bottom: 0 }}>
        <CartesianGrid strokeDasharray="3 3" stroke={css('--border')} horizontal={false} />
        <XAxis type="number" tick={axis()} allowDecimals={false} />
        <YAxis type="category" dataKey="regla" tick={axis()} width={40} />
        <Tooltip {...tip()} formatter={(v, _n, p) => [v, p.payload.significado]} />
        <Bar dataKey="casos" fill={css('--warn')} radius={[0, 4, 4, 0]} />
      </BarChart>
    </ResponsiveContainer>
  )
}
