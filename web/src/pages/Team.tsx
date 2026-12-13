import { Link, useParams } from 'react-router'
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'

import { fmt, type TeamHistory, useApi } from '../api'
import { careers, MIN_CAREER_STARTS } from '../rating'
import { Delta, DriverName, Loader, Medal, Swatch, Tip } from '../ui'

export default function Team() {
  const { id = '' } = useParams()
  const team = useApi<TeamHistory>(`/api/teams/${id}`)
  return <Loader state={team}>{() => <TeamView t={team.data!} />}</Loader>
}

function TeamView({ t }: { t: TeamHistory }) {
  const tick = { fill: 'var(--text-2)', fontSize: 12 }
  const others = [...new Set(t.seasons.map((s) => s.name))].filter((n) => n !== t.name)
  const field = Math.max(10, ...t.seasons.map((s) => s.field ?? 0))
  const bySeason = t.seasons.map((s) => ({ ...s, drivers: t.drivers.filter((d) => d.season === s.season) })).reverse()
  return (
    <>
      <h1><Swatch colour={t.colour} />{t.name}</h1>
      <p className="sub">
        {t.first === t.last ? t.first : `${t.first}–${t.last}`} · {t.seasons.length} {t.seasons.length === 1 ? 'season' : 'seasons'}
        {others.length > 0 && ` · also raced as ${others.join(', ')}`}
      </p>

      {t.seasons.length > 1 && (
        <div className="card" style={{ marginBottom: 16 }}>
          <div className="small" style={{ marginLeft: 40 }}>Average car pace rank by season (1 = fastest car)</div>
          <ResponsiveContainer width="100%" height={200}>
            <LineChart data={t.seasons} margin={{ top: 12, right: 16, bottom: 0, left: 0 }}>
              <CartesianGrid stroke="var(--grid)" vertical={false} />
              <XAxis dataKey="season" tick={tick} stroke="var(--axis)" />
              <YAxis reversed domain={[1, field]} allowDecimals={false} tick={tick} stroke="var(--axis)" width={40} />
              <Tooltip cursor={{ stroke: 'var(--axis)' }} content={({ active, payload }) => {
                const s = payload?.[0]?.payload as (typeof t.seasons)[number] | undefined
                return active && s ? <Tip title={`${s.season} · ${s.name}`} rows={[
                  ['average pace rank', s.avg_pace_rank == null ? '–' : `${fmt(s.avg_pace_rank, 1)} of ${s.field}`],
                ]} /> : null
              }} />
              <Line dataKey="avg_pace_rank" stroke="var(--s1)" strokeWidth={2} isAnimationActive={false} connectNulls
                dot={(p: { cx?: number; cy?: number; index?: number; payload?: (typeof t.seasons)[number] }) =>
                  p.cx == null || p.cy == null || !p.payload ? <g key={p.index} /> : (
                    <circle key={p.index} cx={p.cx} cy={p.cy} r={5} fill={p.payload.colour} stroke="var(--surface)" strokeWidth={2} />
                  )} />
            </LineChart>
          </ResponsiveContainer>
        </div>
      )}

      <h2>Who got the most out of it</h2>
      <p className="sub">
        Each driver's season ratings, weighted by the races they drove for this team (a mid-season move counts only the
        races here). Medals and poles are for this team only. Under {MIN_CAREER_STARTS} starts: listed last, unranked.
      </p>
      <div className="table-wrap" style={{ marginBottom: 24 }}>
        <table>
          <thead>
            <tr>
              <th>#</th><th className="left">Driver</th><th>Seasons</th><th>Starts</th><th>Rating here</th>
              <th title="Grand Prix 1st, 2nd and 3rd places for this team">P1·P2·P3</th><th>Poles</th>
            </tr>
          </thead>
          <tbody>
            {careers(t.drivers).map((c, i) => {
              const ranked = c.starts >= MIN_CAREER_STARTS
              return (
                <tr key={c.latest.driver_id} className={ranked ? '' : 'low'}>
                  <td>{ranked ? i + 1 : ''}</td>
                  <td className="left"><DriverName d={c.latest} /></td>
                  <td>{c.first === c.latest.season ? c.first : `${c.first}–${c.latest.season}`} <span className="small">({c.seasons})</span></td>
                  <td>{c.starts}</td>
                  <td><strong>{fmt(c.rating, 0)}</strong></td>
                  <td><Medal kind={1} v={c.wins} />·<Medal kind={2} v={c.seconds} />·<Medal kind={3} v={c.thirds} /></td>
                  <td><Medal kind="pole" v={c.poles} /></td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>

      <h2>Season by season</h2>
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Season</th><th className="left">Raced as</th><th title="Average pace rank over the season">Car rank</th>
              <th className="left">Drivers (rating, points vs car)</th>
            </tr>
          </thead>
          <tbody>
            {bySeason.map((s) => (
              <tr key={s.season}>
                <td>{s.season}</td>
                <td className="left"><Swatch colour={s.colour} />{s.name}</td>
                <td>{s.avg_pace_rank == null ? '–' : <>{fmt(s.avg_pace_rank, 1)} <span className="small">of {s.field}</span></>}</td>
                <td className="left">
                  {s.drivers.map((d, i) => (
                    <span key={d.driver_id} className={d.low_confidence ? 'low' : ''}>
                      {i > 0 && ' · '}
                      <Link to={`/driver/${d.driver_id}/${d.season}`}>{d.full_name}</Link> {fmt(d.rating, 0)}{' '}
                      <Delta v={d.d_points} digits={0} />
                    </span>
                  ))}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  )
}
