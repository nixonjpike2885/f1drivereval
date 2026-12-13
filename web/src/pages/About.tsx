import type { ReactElement } from 'react'
import { Bar, BarChart, CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'

import { type Expectation, fmt, pct, useApi, useSeason } from '../api'
import { Loader, Tip } from '../ui'

type Key = 'exp_quali_pos' | 'exp_finish_pos' | 'p_podium' | 'p_win' | 'p_pole'
type Series = ReadonlyArray<{ key: Key; name: string; colour: string }>
const PROBS: Series = [
  { key: 'p_podium', name: 'Podium', colour: 'var(--s1)' },
  { key: 'p_win', name: 'Win', colour: 'var(--s2)' },
  { key: 'p_pole', name: 'Pole', colour: 'var(--s3)' },
]
const POSITIONS: Series = [
  { key: 'exp_quali_pos', name: 'Qualifying', colour: 'var(--s1)' },
  { key: 'exp_finish_pos', name: 'Finish', colour: 'var(--s2)' },
]
const tick = { fill: 'var(--text-2)', fontSize: 12 }
const margin = { top: 8, right: 16, bottom: 0, left: 0 }
const rankAxis = <XAxis dataKey="pace_rank" tick={tick} stroke="var(--axis)" />
const title = (r: Expectation) => `Car pace rank ${r.pace_rank}`

export default function About() {
  const { year } = useSeason()
  const exp = useApi<Expectation[]>(`/api/expectations?season=${year}`)
  return (
    <>
      <h1>Methodology</h1>
      <p className="sub">What "driver vs car" means here, step by step, with the {year} expectation curves.</p>
      <div className="prose">
        <h2>1. How fast was each car?</h2>
        <p>
          For every race, each team's car is measured by its faster driver's best qualifying lap of the weekend, as a
          % gap to the fastest car. Teams are ranked on that gap: pace rank 1 is the fastest car that weekend.
        </p>
        <h2>2. What should that car score?</h2>
        <p>
          Across every other season, results are pooled by pace rank and a curve is fitted that can only get worse as
          the car gets slower (isotonic regression). The season being rated is left out so a driver never sets their
          own bar. Points use today's system (25-18-15-12-10-8-6-4-2-1) for every era. Positions scale with the size
          of the field, so the 11-team grid of 2026 can expect P21.
        </p>
        <h2>3. Driver minus car</h2>
        <p>
          Each delta is actual minus expected, signed so that <strong>positive always means the driver beat the
          car</strong> (for positions, finishing higher than expected counts as positive). The rating z-scores three
          parts within the season (qualifying, results, teammate), weights them 35 / 40 / 25 (%) and rescales to
          60–100: the season's best driver gets 100 and its lowest-rated driver 60, game-style. A rating only ranks drivers inside its own season.
        </p>
      </div>
      <Loader state={exp}>{() => <Curves rows={exp.data!} year={year} />}</Loader>
      <div className="prose">
        <h2>Caveats</h2>
        <p>
          <strong>Circularity.</strong> Car pace is measured through the drivers, so a great qualifier makes their
          car look faster, which shrinks their own qualifying delta and makes their teammate look worse. Using the
          faster driver of the pair reduces this but cannot remove it: treat a dominant driver's delta as a floor,
          and lean on the teammate battles.
        </p>
        <p>
          <strong>Saturday pace only.</strong> A car that is stronger in races than in qualifying (or weaker) gets
          a rank that flatters or hurts its drivers' race results.
        </p>
        <ul>
          <li><strong>Mechanical DNFs</strong> are left out of expectations and deltas, and shown separately.</li>
          <li><strong>Driver-caused DNFs</strong> count: 0 points and no finish position. Position averages use finishes only.</li>
          <li><strong>Unclear causes</strong> (collisions, accidents, plain "Retired") count, but are flagged on the driver page.
            Since 2023 the results source only says "Retired", so most recent DNFs land here.</li>
          <li><strong>Grid penalties</strong> do not touch qualifying stats; they do change positions gained.</li>
          <li><strong>Sprints</strong> are stored but kept out of every stat, points included, so totals sit below the
            official standings.</li>
          <li><strong>Mid-season changes:</strong> each driver is compared only with whoever shared the car that race.</li>
          <li><strong>Small samples:</strong> under 5 starts the rating shows grey, as low confidence.</li>
        </ul>
      </div>
    </>
  )
}

function Curves({ rows, year }: { rows: Expectation[]; year: number }) {
  const fitted = rows[0]?.fit_seasons.split(',') ?? []
  return (
    <>
      <h2>{year} expectations by car pace rank</h2>
      <p className="sub">
        Fitted on {fitted.length > 1 ? `${fitted[0]}–${fitted[fitted.length - 1]}, without ${year}` : fitted.join('') || 'nothing yet'}.
        1 = fastest car.
      </p>
      <div style={{ display: 'grid', gap: 12, gridTemplateColumns: 'repeat(auto-fill, minmax(380px, 1fr))' }}>
        <Card title="Expected points per race">
          <BarChart data={rows} margin={margin}>
            <CartesianGrid stroke="var(--grid)" vertical={false} />
            {rankAxis}
            <YAxis tick={tick} stroke="var(--axis)" width={32} />
            <Tooltip cursor={{ fill: 'var(--grid)', opacity: 0.5 }} content={({ active, payload }) => {
              const r = payload?.[0]?.payload as Expectation | undefined
              return active && r ? <Tip title={title(r)} rows={[['points per race', fmt(r.exp_points)]]} /> : null
            }} />
            <Bar dataKey="exp_points" fill="var(--s1)" maxBarSize={24} radius={[4, 4, 0, 0]} isAnimationActive={false} />
          </BarChart>
        </Card>
        <Card title="Chance per race">
          {lines(rows, PROBS, { domain: [0, 1], tickFormatter: pct }, pct)}
        </Card>
        <Card title="Expected position (finish: classified, non-mechanical)">
          {lines(rows, POSITIONS, { domain: [1, 'dataMax'], reversed: true, allowDecimals: false }, (v) => `P${fmt(v)}`)}
        </Card>
      </div>
      <details style={{ margin: '12px 0' }}>
        <summary>Table view</summary>
        <div className="table-wrap">
          <table>
            <thead>
              <tr><th>Pace rank</th><th>Quali pos.</th><th>Finish pos.</th><th>Points</th><th>Podium</th><th>Win</th><th>Pole</th></tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.pace_rank}>
                  <td>{r.pace_rank}</td><td>{fmt(r.exp_quali_pos)}</td><td>{fmt(r.exp_finish_pos)}</td>
                  <td>{fmt(r.exp_points)}</td><td>{pct(r.p_podium)}</td><td>{pct(r.p_win)}</td><td>{pct(r.p_pole)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </>
  )
}

function Card({ title, children }: { title: string; children: ReactElement }) {
  return (
    <div className="card">
      <div className="small" style={{ marginBottom: 8 }}>{title}</div>
      <ResponsiveContainer width="100%" height={240}>{children}</ResponsiveContainer>
    </div>
  )
}

function lines(rows: Expectation[], series: Series, y: Record<string, unknown>, show: (v: number | null) => string) {
  return (
    <LineChart data={rows} margin={margin}>
      <CartesianGrid stroke="var(--grid)" vertical={false} />
      {rankAxis}
      <YAxis tick={tick} stroke="var(--axis)" width={40} {...y} />
      <Tooltip cursor={{ stroke: 'var(--axis)' }} content={({ active, payload }) => {
        const r = payload?.[0]?.payload as Expectation | undefined
        return active && r ? <Tip title={title(r)} rows={series.map((s) => [s.name, show(r[s.key])])} /> : null
      }} />
      <Legend itemSorter={null} formatter={(name) => <span style={{ color: 'var(--text-2)', fontSize: 12 }}>{name}</span>} />
      {series.map((s) => (
        <Line key={s.key} dataKey={s.key} name={s.name} stroke={s.colour} strokeWidth={2} isAnimationActive={false}
          dot={{ r: 4, fill: s.colour, stroke: 'var(--surface)', strokeWidth: 2 }} />
      ))}
    </LineChart>
  )
}
