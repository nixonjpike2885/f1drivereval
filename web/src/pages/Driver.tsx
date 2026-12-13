import { useState } from 'react'
import { Link, useParams } from 'react-router'
import { Bar, BarChart, CartesianGrid, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'

import { type CarPace, type DriverRace, type DriverSeason, fmt, useApi } from '../api'
import { careerRating, RATING_FLOOR } from '../rating'
import { Delta, Loader, Medal, Swatch, Tip } from '../ui'

type Metric = 'd_points' | 'd_quali'
const METRICS: Record<Metric, { label: string; unit: string; digits: number }> = {
  d_points: { label: 'Points vs car', unit: 'points', digits: 1 },
  d_quali: { label: 'Qualifying vs car', unit: 'places', digits: 1 },
}
type Row = DriverRace & { value: number | null; car: CarPace | undefined; teams: number }

export default function Driver() {
  const { id = '', year = '' } = useParams()
  const summary = useApi<DriverSeason>(`/api/drivers/${id}?season=${year}`)
  const seasons = useApi<DriverSeason[]>(`/api/drivers/${id}/seasons`)
  const races = useApi<DriverRace[]>(`/api/drivers/${id}/races?season=${year}`)
  const pace = useApi<CarPace[]>(`/api/seasons/${year}/car-pace`)
  const all = { data: summary.data && races.data && pace.data && seasons.data ? true : undefined,
    loading: summary.loading || races.loading || pace.loading || seasons.loading,
    error: summary.error ?? races.error ?? pace.error ?? seasons.error }
  return <Loader state={all}>{() => <DriverView d={summary.data!} races={races.data!} pace={pace.data!} seasons={seasons.data!} />}</Loader>
}

function DriverView({ d, races, pace, seasons }: { d: DriverSeason; races: DriverRace[]; pace: CarPace[]; seasons: DriverSeason[] }) {
  const [metric, setMetric] = useState<Metric>('d_points')
  const teamsIn = new Map<number, number>()
  pace.forEach((p) => teamsIn.set(p.race_id, Math.max(teamsIn.get(p.race_id) ?? 0, p.pace_rank ?? 0)))
  const rows: Row[] = races.map((r) => ({ ...r, value: r[metric], teams: teamsIn.get(r.race_id) ?? 0,
    car: pace.find((p) => p.race_id === r.race_id && p.team_id === r.team_id) }))
  const maxTeams = Math.max(10, ...teamsIn.values())
  const { unit, digits } = METRICS[metric]
  const tick = { fill: 'var(--text-2)', fontSize: 12 }

  return (
    <>
      <h1><Swatch colour={d.colour} />{d.full_name}</h1>
      <p className="sub">
        {d.team_name} · {d.season} · {d.starts} starts · Grand Prix P1 ×{d.wins}, P2 ×{d.seconds}, P3 ×{d.thirds}
        {d.low_confidence && <span className="badge">low confidence: under 5 starts</span>}
      </p>
      <div className="cards">
        <div className="card tile">
          <div className="label">Rating (60–100, default weights)</div>
          <div className={`value ${d.low_confidence ? 'low' : ''}`}>{fmt(d.rating, 0)}</div>
          <div className="note"><Link to={`/season/${d.season}/rating`}>Change the weights</Link></div>
        </div>
        <div className="card tile">
          <div className="label">Career rating (all seasons, weighted by starts)</div>
          <div className="value">{fmt(careerRating(seasons), 0)}</div>
          <div className="note">
            {seasons.map((s, i) => (
              <span key={s.season} className={s.low_confidence ? 'low' : ''}>
                {i > 0 && ' · '}<Link to={`/driver/${s.driver_id}/${s.season}`}>{s.season}</Link> {fmt(s.rating, 0)}
                {s.low_confidence && ` (${s.starts} starts)`}
              </span>
            ))}
          </div>
        </div>
        <div className="card tile">
          <div className="label">Points vs car</div>
          <div className="value"><Delta v={d.d_points} digits={0} /></div>
          <div className="note">
            {fmt(d.exp_points == null || d.d_points == null ? null : d.exp_points + d.d_points, 0)} scored vs{' '}
            {fmt(d.exp_points, 0)} expected (current points system, mechanical DNFs left out)
          </div>
        </div>
        <div className="card tile">
          <div className="label">Qualifying vs car</div>
          <div className="value"><Delta v={d.d_quali} digits={1} /></div>
          <div className="note">avg P{fmt(d.avg_quali, 1)} vs P{fmt(d.exp_quali, 1)} expected</div>
        </div>
        <div className="card tile">
          <div className="label">Teammate head-to-head (quali · race)</div>
          <div className="value">
            {d.quali_h2h_won}–{d.quali_h2h_total - d.quali_h2h_won} · {d.race_h2h_won}–{d.race_h2h_total - d.race_h2h_won}
          </div>
          <div className="note">
            median qualifying gap: {gap(d.tm_quali_gap_pct)}
          </div>
        </div>
      </div>

      {seasons.length > 1 && (
        <div className="card" style={{ marginBottom: 16 }}>
          <div className="small" style={{ marginLeft: 40 }}>Rating by season (dot = that year's team colour)</div>
          <ResponsiveContainer width="100%" height={200}>
            <LineChart data={seasons} margin={{ top: 12, right: 16, bottom: 0, left: 0 }}>
              <CartesianGrid stroke="var(--grid)" vertical={false} />
              <XAxis dataKey="season" tick={tick} stroke="var(--axis)" />
              <YAxis domain={[RATING_FLOOR, 100]} tick={tick} stroke="var(--axis)" width={40} />
              <Tooltip cursor={{ stroke: 'var(--axis)' }} content={({ active, payload }) => {
                const s = payload?.[0]?.payload as DriverSeason | undefined
                return active && s ? <Tip title={`${s.season} · ${s.team_name}`} rows={[
                  ['rating', fmt(s.rating, 0)], ['starts', `${s.starts}${s.low_confidence ? ' (low confidence)' : ''}`],
                ]} /> : null
              }} />
              <Line dataKey="rating" stroke="var(--s1)" strokeWidth={2} isAnimationActive={false} connectNulls
                dot={(p: { cx?: number; cy?: number; index?: number; payload?: DriverSeason }) => p.cx == null || p.cy == null || !p.payload ? <g key={p.index} /> : (
                  <circle key={p.payload.season} cx={p.cx} cy={p.cy} r={p.payload.season === d.season ? 7 : 5}
                    fill={p.payload.colour} stroke={p.payload.season === d.season ? 'var(--text)' : 'var(--surface)'} strokeWidth={2}
                    opacity={p.payload.low_confidence ? 0.45 : 1} />
                )} />
            </LineChart>
          </ResponsiveContainer>
        </div>
      )}

      <div className="card">
        <div className="controls" role="group" aria-label="Metric">
          {(Object.keys(METRICS) as Metric[]).map((m) => (
            <button key={m} className="toggle" aria-pressed={m === metric} onClick={() => setMetric(m)}>{METRICS[m].label}</button>
          ))}
          <span className="small">per race; above zero = beat the car</span>
        </div>
        <ResponsiveContainer width="100%" height={260}>
          <BarChart data={rows} syncId="driver" margin={{ top: 8, right: 16, bottom: 0, left: 0 }}>
            <CartesianGrid stroke="var(--grid)" vertical={false} />
            <XAxis dataKey="round" tick={tick} stroke="var(--axis)" />
            <YAxis tick={tick} stroke="var(--axis)" width={40} />
            <ReferenceLine y={0} stroke="var(--axis)" />
            <Tooltip cursor={{ fill: 'var(--grid)', opacity: 0.5 }} content={({ active, payload }) => {
              const r = payload?.[0]?.payload as Row | undefined
              return active && r ? <Tip title={`R${r.round} ${r.race_name}`} rows={[
                [unit, r.value == null ? 'not rated' : <Delta v={r.value} digits={digits} />],
                ...(notes(r) ? [['', notes(r)] as [string, string]] : []),
              ]} /> : null
            }} />
            <Bar dataKey="value" maxBarSize={24} isAnimationActive={false} shape={DeltaBar} />
          </BarChart>
        </ResponsiveContainer>
        <div className="small" style={{ margin: '8px 0 0 40px' }}>Car pace rank per race (1 = fastest car)</div>
        <ResponsiveContainer width="100%" height={160}>
          <LineChart data={rows} syncId="driver" margin={{ top: 8, right: 16, bottom: 8, left: 0 }}>
            <CartesianGrid stroke="var(--grid)" vertical={false} />
            <XAxis dataKey="round" tick={tick} stroke="var(--axis)" />
            <YAxis reversed domain={[1, maxTeams]} allowDecimals={false} tick={tick} stroke="var(--axis)" width={40} />
            <Tooltip cursor={{ stroke: 'var(--axis)' }} content={({ active, payload }) => {
              const r = payload?.[0]?.payload as Row | undefined
              return active && r ? <Tip title={`R${r.round} ${r.race_name}`} rows={[
                ['pace rank', r.pace_rank == null ? '–' : `${r.pace_rank} of ${r.teams}`],
                ['quali gap to fastest car', r.car ? `${fmt(r.car.quali_gap_pct, 2)}%` : '–'],
              ]} /> : null
            }} />
            <Line dataKey="pace_rank" stroke="var(--s1)" strokeWidth={2} isAnimationActive={false}
              dot={{ r: 4, fill: 'var(--s1)', stroke: 'var(--surface)', strokeWidth: 2 }} connectNulls />
          </LineChart>
        </ResponsiveContainer>
      </div>

      <h2>Race by race</h2>
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Rnd</th><th className="left">Race</th><th>Car rank</th><th>Quali</th><th>exp</th><th>Grid</th>
              <th>Finish</th><th>exp</th><th title="Current points system">Points</th><th>exp</th><th>vs car</th>
              <th className="left">vs teammate</th><th className="left">Notes</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.race_id}>
                <td>{r.round}</td>
                <td className="left">{r.race_name}{r.team_id !== d.team_id && <span className="flag">({r.team_id})</span>}</td>
                <td>{r.pace_rank ?? '–'}</td>
                <td>{r.quali_pos === 1 ? <Medal kind="pole" v={1} /> : r.quali_pos ?? '–'}</td><td className="small">{fmt(r.exp_quali_pos)}</td>
                <td>{r.started ? r.grid : '–'}</td>
                <td>{r.finish_pos && r.finish_pos <= 3 ? <Medal kind={r.finish_pos as 1 | 2 | 3} v={r.finish_pos} /> : r.finish_pos ?? (r.started ? 'DNF' : 'DNS')}</td><td className="small">{fmt(r.exp_finish_pos)}</td>
                <td>{r.started ? r.points_std : '–'}</td><td className="small">{fmt(r.exp_points)}</td>
                <td><Delta v={r.d_points} /></td>
                <td className="left">{r.teammate_id ? `${r.teammate_id.toUpperCase()}: Q ${ahead(r.quali_ahead)}, R ${ahead(r.race_ahead)}` : '–'}</td>
                <td className="left small">{notes(r)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  )
}

const gap = (v: number | null) => (v == null ? '–' : `${v <= 0 ? 'faster' : 'slower'} by ${Math.abs(v).toFixed(2)}%`)
const ahead = (v: boolean | null) => (v == null ? '–' : v ? 'ahead' : 'behind')

function notes(r: DriverRace) {
  const out = []
  if (!r.started) out.push('did not start')
  else if (r.dnf_cause === 'mechanical') out.push(`DNF, mechanical (${r.status}): left out of the deltas`)
  else if (r.dnf_cause === 'driver') out.push(`DNF, driver (${r.status})`)
  else if (r.dnf_cause === 'other') out.push(`⚠ DNF, cause unclear (${r.status}): counted, judge for yourself`)
  return out.join(' · ')
}

/** Bar with a 4px rounded data end and a square end on the zero baseline, in either direction. */
function DeltaBar(p: { x?: number; y?: number; width?: number; height?: number; payload?: Row }) {
  const { x = 0, y = 0, width = 0, height = 0, payload } = p
  if (payload?.value == null || !width) return <g />
  const top = Math.min(y, y + height)
  const h = Math.abs(height)
  const r = Math.min(4, h, width / 2)
  const up = payload.value >= 0
  const path = up
    ? `M${x},${top + h}V${top + r}Q${x},${top} ${x + r},${top}H${x + width - r}Q${x + width},${top} ${x + width},${top + r}V${top + h}Z`
    : `M${x},${top}V${top + h - r}Q${x},${top + h} ${x + r},${top + h}H${x + width - r}Q${x + width},${top + h} ${x + width},${top + h - r}V${top}Z`
  return <path d={path} fill={up ? 'var(--pos)' : 'var(--neg)'} />
}
