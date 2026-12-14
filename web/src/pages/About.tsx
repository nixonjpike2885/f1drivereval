import type { ReactElement } from 'react'
import { Bar, BarChart, CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'

import { type ExpectedByRank, type Expectations, fmt, pct, type RivalCurve, useApi, useSeason } from '../api'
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
const title = (r: ExpectedByRank) => `Car pace rank ${r.pace_rank}`
const RIVALS = [
  { key: 'p_quali_ahead', name: 'Qualifying', colour: 'var(--s1)' },
  { key: 'p_finish_ahead', name: 'Race (you finish, no breakdown)', colour: 'var(--s2)' },
] as const
const advText = (v: number) => (v === 0 ? 'same pace' : `rival ${Math.abs(v).toFixed(1)}% ${v > 0 ? 'faster' : 'slower'}`)

export default function About() {
  const { year } = useSeason()
  const exp = useApi<Expectations>(`/api/expectations?season=${year}`)
  return (
    <>
      <h1>Methodology</h1>
      <p className="sub">What "driver vs car" means here, step by step, with the {year} expectation curves.</p>
      <div className="prose">
        <h2>1. How fast was each car?</h2>
        <p>
          For every race, each car is measured by its faster driver's qualifying laps, as a % gap to the fastest car.
          Two cars are only compared in a session both ran, so a lap on a rubbered-in or drying track is never set
          against one from earlier: the cars in the last session are timed against each other there, and a car
          knocked out earlier is timed against the slowest car that went through, in the session both ran, plus that
          car's own gap. Until 2009 Q3 was run on race fuel, so for those years it is left out. Pace rank 1 is the
          fastest car that weekend.
        </p>
        <p>
          The faster driver's lap is then corrected for that driver, to what an average driver would have done in the
          car: otherwise a star's teammate is measured against the star. Each driver's pace comes from their gaps to
          teammates across their whole career, and drivers moving teams link everyone into one scale: if Albon matches
          his Williams teammates, his gap to Verstappen says Verstappen is fast, not that Albon is slow. A season's
          correction comes from the driver's other seasons, so nobody's own season sets their car's pace.
        </p>
        <h2>2. What should that car score?</h2>
        <p>
          From every other season comes a curve of how often a rival qualified or finished ahead, by how much faster
          their car was (first chart below). Adding those chances up over that race's field gives how many drivers to
          expect ahead, so the expected position is that number plus one. A car well clear of the rest expects more
          than one only just ahead, even at the same pace rank. Points, podiums, wins and poles then come from what
          drivers in cars of the same pace rank (6th and slower together) scored with as many drivers expected ahead.
          Every curve can only get worse as the car gets slower (isotonic regression), and the season being rated is
          left out so a driver never sets their own bar. Points use today's system (25-18-15-12-10-8-6-4-2-1) for
          every era.
        </p>
        <h2>3. Driver minus car</h2>
        <p>
          Each delta is actual minus expected, signed so that <strong>positive always means the driver beat the
          car</strong> (for positions, finishing higher than expected counts as positive). The rating z-scores three
          parts within the season (qualifying, results, teammate), weights them 35 / 40 / 25 (%) and rescales to
          60–100: the season's best driver gets 100 and its lowest-rated regular 60, game-style. Drivers with fewer than 5
          starts don't set that scale (one bad weekend would squash everyone else), so they can rate below 60. A
          rating only ranks drivers inside its own season.
        </p>
      </div>
      <Loader state={exp}>{() => <Curves exp={exp.data!} year={year} />}</Loader>
      <div className="prose">
        <h2>Caveats</h2>
        <p>
          <strong>Circularity.</strong> Car pace is measured through the drivers. Correcting each lap for its driver
          stops a star's teammate being judged against the star, but teammate gaps can't tell a great driver from a
          car that only suits one driver, and a driver seen in one season only counts as average.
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
          <li><strong>Small samples:</strong> under 5 starts the rating shows grey, as low confidence, and can fall below 60.</li>
        </ul>
      </div>
    </>
  )
}

function Curves({ exp, year }: { exp: Expectations; year: number }) {
  const { curve, by_rank: rows } = exp
  const fitted = curve[0]?.fit_seasons.split(',') ?? []
  return (
    <>
      <h2>{year} expectations</h2>
      <p className="sub">
        Curves fitted on {fitted.length > 1 ? `${fitted[0]}–${fitted[fitted.length - 1]}, without ${year}` : fitted.join('') || 'nothing yet'}.
        The rest are {year}'s averages per car pace rank (1 = fastest car).
      </p>
      <div style={{ display: 'grid', gap: 12, gridTemplateColumns: 'repeat(auto-fill, minmax(380px, 1fr))' }}>
        <Card title="Chance a rival is ahead, by how much faster their car was (%)">
          <LineChart data={curve} margin={margin}>
            <CartesianGrid stroke="var(--grid)" vertical={false} />
            <XAxis dataKey="adv_pct" type="number" domain={[-3, 3]} ticks={[-3, -2, -1, 0, 1, 2, 3]} tick={tick} stroke="var(--axis)" />
            <YAxis domain={[0, 1]} tickFormatter={pct} tick={tick} stroke="var(--axis)" width={40} />
            <Tooltip cursor={{ stroke: 'var(--axis)' }} content={({ active, payload }) => {
              const r = payload?.[0]?.payload as RivalCurve | undefined
              return active && r ? <Tip title={advText(r.adv_pct)} rows={RIVALS.map((s) => [s.name, pct(r[s.key])])} /> : null
            }} />
            <Legend itemSorter={null} formatter={(name) => <span style={{ color: 'var(--text-2)', fontSize: 12 }}>{name}</span>} />
            {RIVALS.map((s) => (
              <Line key={s.key} dataKey={s.key} name={s.name} stroke={s.colour} strokeWidth={2} dot={false} isAnimationActive={false} />
            ))}
          </LineChart>
        </Card>
        <Card title="Expected points per race">
          <BarChart data={rows} margin={margin}>
            <CartesianGrid stroke="var(--grid)" vertical={false} />
            {rankAxis}
            <YAxis tick={tick} stroke="var(--axis)" width={32} />
            <Tooltip cursor={{ fill: 'var(--grid)', opacity: 0.5 }} content={({ active, payload }) => {
              const r = payload?.[0]?.payload as ExpectedByRank | undefined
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

function lines(rows: ExpectedByRank[], series: Series, y: Record<string, unknown>, show: (v: number | null) => string) {
  return (
    <LineChart data={rows} margin={margin}>
      <CartesianGrid stroke="var(--grid)" vertical={false} />
      {rankAxis}
      <YAxis tick={tick} stroke="var(--axis)" width={40} {...y} />
      <Tooltip cursor={{ stroke: 'var(--axis)' }} content={({ active, payload }) => {
        const r = payload?.[0]?.payload as ExpectedByRank | undefined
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
