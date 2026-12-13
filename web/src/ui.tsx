import type { ReactNode } from 'react'
import { Link } from 'react-router'

import { signed } from './api'

/** Signed delta; positive always means the driver beat the car. The sign carries meaning, colour repeats it. */
export function Delta({ v, digits = 1 }: { v: number | null | undefined; digits?: number }) {
  const tone = v == null || Math.abs(v) < 0.5 * 10 ** -digits ? '' : v > 0 ? 'pos' : 'neg'
  return <span className={`delta ${tone}`}>{signed(v, digits)}</span>
}

export const Swatch = ({ colour }: { colour: string }) => (
  <span className="swatch" style={{ background: colour }} aria-hidden="true" />
)

export function DriverName({ d }: { d: { driver_id: string; season: number; full_name: string; colour: string } }) {
  return (
    <>
      <Swatch colour={d.colour} />
      <Link to={`/driver/${d.driver_id}/${d.season}`}>{d.full_name}</Link>
    </>
  )
}

export const TeamLink = ({ id, name }: { id: string; name: string }) => <Link to={`/team/${id}`}>{name}</Link>

const MEDAL = { 1: ['p1', 'Win'], 2: ['p2', 'Second place'], 3: ['p3', 'Third place'], pole: ['pole', 'Pole position'] } as const

/** Gold, silver or bronze disc (purple for pole) behind a value; zero or missing stays plain. */
export function Medal({ kind, v }: { kind: keyof typeof MEDAL; v: number | null | undefined }) {
  const [cls, title] = MEDAL[kind]
  return v ? <span className={`medal ${cls}`} title={title}>{v}</span> : <>{v ?? '–'}</>
}

/** First load shows a message; later loads keep the old render dimmed. */
export function Loader({ state, children }: { state: { data?: unknown; error?: string; loading: boolean }; children: () => ReactNode }) {
  if (state.error) return <p className="error">Could not load data: {state.error}</p>
  if (state.data === undefined) return <p className="sub">Loading…</p>
  return <div className={state.loading ? 'stale' : ''}>{children()}</div>
}

/** Tooltip box for Recharts: value first, label after. */
export function Tip({ title, rows, footer }: { title: string; rows: Array<[string, ReactNode]>; footer?: ReactNode }) {
  return (
    <div className="chart-tip">
      <div className="muted">{title}</div>
      {rows.map(([label, value]) => (
        <div key={label}>
          <strong>{value}</strong> <span className="muted">{label}</span>
        </div>
      ))}
      {footer && <div className="foot">{footer}</div>}
    </div>
  )
}
