import { type MouseEvent, useState } from 'react'
import { useNavigate } from 'react-router'
import { CartesianGrid, Label, ReferenceLine, ResponsiveContainer, Scatter, ScatterChart, XAxis, YAxis } from 'recharts'

import { type DriverSeason, fmt, useApi, useSeason } from '../api'
import { Delta, DriverName, Loader, Tip } from '../ui'

type Stat = 'points' | 'quali' | 'podiums'
// actual is rebuilt from expected + delta so both cover the same races (mechanical DNFs out, current points system)
const STATS: Record<Stat, { label: string; digits: number; lowerIsBetter: boolean; get: (d: DriverSeason) => [number, number] | null }> = {
  points: { label: 'Season points', digits: 0, lowerIsBetter: false,
    get: (d) => (d.exp_points == null || d.d_points == null ? null : [d.exp_points, d.exp_points + d.d_points]) },
  quali: { label: 'Average qualifying position', digits: 1, lowerIsBetter: true,
    get: (d) => (d.exp_quali == null || d.d_quali == null ? null : [d.exp_quali, d.exp_quali - d.d_quali]) },
  podiums: { label: 'Podiums', digits: 1, lowerIsBetter: false,
    get: (d) => (d.exp_podiums == null || d.d_podiums == null ? null : [d.exp_podiums, d.exp_podiums + d.d_podiums]) },
}
type Point = DriverSeason & { expected: number; actual: number; delta: number }
type Dot = { id: string; x: number; y: number }

/** The dot nearest the pointer (within `reach` px), plus the ids of dots sitting on almost the same spot as it. */
export function pick(dots: Dot[], x: number, y: number, reach = 40, spot = 6) {
  const dist = (d: Dot, px: number, py: number) => Math.hypot(d.x - px, d.y - py)
  const best = dots.reduce<Dot | null>((b, d) => (dist(d, x, y) < (b ? dist(b, x, y) : reach) ? d : b), null)
  return best && { ...best, others: dots.filter((d) => d !== best && dist(d, best.x, best.y) <= spot).map((d) => d.id) }
}

/** Black or white, whichever reads better on the team colour (WCAG relative luminance). */
function ink(hex: string) {
  const lin = (i: number) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  }
  return 0.2126 * lin(1) + 0.7152 * lin(3) + 0.0722 * lin(5) > 0.179 ? '#111111' : '#ffffff'
}

export default function Chart() {
  const { year } = useSeason()
  const drivers = useApi<DriverSeason[]>(`/api/seasons/${year}/drivers`)
  const [stat, setStat] = useState<Stat>('points')
  return (
    <>
      <h1>{year}: who beat their car?</h1>
      <p className="sub">
        Each dot is a driver: expected value for their car (across) against what they got (up). Above the dashed line
        means they beat the car; below means they fell short.{' '}
        {STATS[stat].lowerIsBetter && 'Both axes run from P1, so above the line is still better. '}
        Click a dot for the driver page.
      </p>
      <div className="controls" role="group" aria-label="Statistic">
        {(Object.keys(STATS) as Stat[]).map((s) => (
          <button key={s} className="toggle" aria-pressed={s === stat} onClick={() => setStat(s)}>{STATS[s].label}</button>
        ))}
      </div>
      <Loader state={drivers}>{() => <Scatterplot key={stat} data={drivers.data!} stat={stat} />}</Loader>
    </>
  )
}

function Scatterplot({ data, stat }: { data: DriverSeason[]; stat: Stat }) {
  const navigate = useNavigate()
  const [hover, setHover] = useState<(Dot & { others: string[]; width: number }) | null>(null)
  const { label, digits, lowerIsBetter, get } = STATS[stat]
  const points: Point[] = data.flatMap((d) => {
    const v = get(d)
    return v ? [{ ...d, expected: v[0], actual: v[1], delta: lowerIsBetter ? v[0] - v[1] : v[1] - v[0] }] : []
  })
  const values = points.flatMap((p) => [p.expected, p.actual])
  const pad = (Math.max(...values) - Math.min(...values)) * 0.05 || 1
  const lo = lowerIsBetter ? 1 : Math.max(0, Math.floor(Math.min(...values) - pad))
  const hi = Math.ceil(Math.max(...values) + pad)
  const axis = { type: 'number' as const, domain: [lo, hi], reversed: lowerIsBetter, stroke: 'var(--axis)',
    tick: { fill: 'var(--text-2)', fontSize: 12 }, allowDataOverflow: true }
  const active = points.find((p) => p.driver_id === hover?.id)
  const others = points.filter((p) => hover?.others.includes(p.driver_id))

  // hit-test the drawn dots ourselves so a dot buried in a pile is still reachable: the nearest one wins
  const onMove = (e: MouseEvent<HTMLDivElement>) => {
    const wrap = e.currentTarget.getBoundingClientRect()
    const svg = e.currentTarget.querySelector('svg.recharts-surface')?.getBoundingClientRect()
    if (!svg) return
    const dots = Array.from(e.currentTarget.querySelectorAll<SVGCircleElement>('circle[data-driver]'), (c) => ({
      id: c.dataset.driver!, x: c.cx.baseVal.value + svg.left - wrap.left, y: c.cy.baseVal.value + svg.top - wrap.top }))
    const got = pick(dots, e.clientX - wrap.left, e.clientY - wrap.top)
    setHover((h) => (h?.id === got?.id ? h : got && { ...got, width: wrap.width }))
  }

  return (
    <>
      <div className="card">
        <div style={{ position: 'relative', cursor: active ? 'pointer' : undefined }} onMouseMove={onMove}
          onMouseLeave={() => setHover(null)} onClick={() => active && navigate(`/driver/${active.driver_id}/${active.season}`)}>
        <ResponsiveContainer width="100%" height={520}>
          <ScatterChart margin={{ top: 16, right: 32, bottom: 32, left: 16 }}>
            <CartesianGrid stroke="var(--grid)" />
            <XAxis dataKey="expected" name="Expected" {...axis}>
              <Label value={`Expected (${label.toLowerCase()})`} position="bottom" offset={12} fill="var(--text-2)" />
            </XAxis>
            <YAxis dataKey="actual" name="Actual" {...axis}>
              <Label value="Actual" angle={-90} position="insideLeft" fill="var(--text-2)" />
            </YAxis>
            <ReferenceLine segment={[{ x: lo, y: lo }, { x: hi, y: hi }]} stroke="var(--text-2)" strokeWidth={1.5}
              strokeDasharray="6 4" />
            {/* the active dot is drawn last, so it sits on top of any pile */}
            <Scatter data={active ? [...points.filter((p) => p !== active), active] : points} isAnimationActive={false}
              shape={(s: { cx?: number; cy?: number; payload?: Point }) => {
              const p = s.payload
              if (s.cx == null || s.cy == null || !p) return <g />
              const on = p === active
              return (
                <g opacity={p.low_confidence && !on ? 0.45 : 1}>
                  {on && <circle cx={s.cx} cy={s.cy} r={14} fill="none" stroke="var(--text)" strokeWidth={2} />}
                  <circle data-driver={p.driver_id} cx={s.cx} cy={s.cy} r={11} fill={p.colour} stroke="var(--surface)"
                    strokeWidth={2} />
                  <text x={s.cx} y={s.cy} textAnchor="middle" dominantBaseline="central" fontSize={10} fontWeight={600}
                    fill={ink(p.colour)}>{p.number}</text>
                </g>
              )
            }} />
          </ScatterChart>
        </ResponsiveContainer>
        {active && hover && (
          <div className="chart-float" style={{ top: hover.y,
            ...(hover.x > hover.width - 300 ? { right: hover.width - hover.x + 18 } : { left: hover.x + 18 }) }}>
            <Tip title={`#${active.number} ${active.full_name} · ${active.team_name}`} rows={[
              [stat === 'quali' ? 'positions better than car' : 'vs car', <Delta v={active.delta} digits={digits} />],
              ['actual', fmt(active.actual, digits)], ['expected', fmt(active.expected, digits)],
            ]} footer={others.length > 0 && `Also on this spot: ${others.map((p) => `#${p.number} ${p.full_name}`).join(', ')}`} />
          </div>
        )}
        </div>
        <p className="small">
          Dashed line: actual = expected · dots show car numbers in team colours · faded: under 5 starts (low
          confidence). Point near a dot for its name; in a pile, the dot closest to the pointer comes to the front.
        </p>
      </div>
      <h2>Table view</h2>
      <div className="table-wrap">
        <table>
          <thead><tr><th>No.</th><th className="left">Driver</th><th className="left">Team</th><th>Expected</th><th>Actual</th><th>vs car</th></tr></thead>
          <tbody>
            {[...points].sort((a, b) => b.delta - a.delta).map((p) => (
              <tr key={p.driver_id} className={p.low_confidence ? 'low' : ''}>
                <td>{p.number}</td>
                <td className="left"><DriverName d={p} /></td>
                <td className="left">{p.team_name}</td>
                <td>{fmt(p.expected, digits)}</td>
                <td>{fmt(p.actual, digits)}</td>
                <td><Delta v={p.delta} digits={digits} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  )
}
