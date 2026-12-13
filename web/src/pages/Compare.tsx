import { type ReactNode, useState } from 'react'
import { useSearchParams } from 'react-router'

import { type DriverSeason, fmt, pct, signed, useApi, useSeason } from '../api'
import { Delta, DriverName, Loader, Medal, TeamLink } from '../ui'

const gap = (v: number | null) => (v == null ? '–' : `${signed(v, 2)}%`)
const ROWS: Array<[string, (d: DriverSeason) => ReactNode]> = [
  ['Team', (d) => <TeamLink id={d.team_id} name={d.team_name} />],
  ['Rating (60–100 within its season)', (d) => fmt(d.rating, 0)],
  ['Starts', (d) => d.starts],
  ['Average qualifying position', (d) => fmt(d.avg_quali)],
  ['   vs car', (d) => <Delta v={d.d_quali} />],
  ['Average finish', (d) => fmt(d.avg_finish)],
  ['   vs car', (d) => <Delta v={d.d_finish} />],
  ['Points (as awarded)', (d) => d.points],
  ['Average grid (penalties included)', (d) => fmt(d.avg_grid)],
  ['Points per race', (d) => fmt(d.points_per_race)],
  ['   vs car, per race', (d) => <Delta v={d.d_points_per_race} />],
  ['   vs car, season', (d) => <Delta v={d.d_points} digits={0} />],
  ['Wins (rate)', (d) => `${d.wins} (${pct(d.win_rate)})`],
  ['   vs car', (d) => <Delta v={d.d_wins} />],
  ['Grand Prix P1 · P2 · P3', (d) => <><Medal kind={1} v={d.wins} /> · <Medal kind={2} v={d.seconds} /> · <Medal kind={3} v={d.thirds} /></>],
  ['Podiums (rate)', (d) => `${d.podiums} (${pct(d.podium_rate)})`],
  ['   vs car', (d) => <Delta v={d.d_podiums} />],
  ['Poles (rate)', (d) => <><Medal kind="pole" v={d.poles} /> ({pct(d.pole_rate)})</>],
  ['   vs car', (d) => <Delta v={d.d_poles} />],
  ['Front rows (rate)', (d) => `${d.front_rows} (${pct(d.front_row_rate)})`],
  ['Top 10s (rate)', (d) => `${d.top10s} (${pct(d.top10_rate)})`],
  ['Positions gained per race', (d) => signed(d.positions_gained)],
  ['DNFs (driver · mechanical · other)', (d) => `${d.dnfs} (${d.dnf_driver} · ${d.dnf_mech} · ${d.dnf_other})`],
  ['Qualifying H2H vs teammate', (d) => `${d.quali_h2h_won}–${d.quali_h2h_total - d.quali_h2h_won}`],
  ['Race H2H vs teammate', (d) => `${d.race_h2h_won}–${d.race_h2h_total - d.race_h2h_won}`],
  ['Median qualifying gap to teammate', (d) => gap(d.tm_quali_gap_pct)],
]

export default function Compare() {
  const { year, seasons } = useSeason()
  const [search, setSearch] = useSearchParams()
  const picks = search.getAll('d')
  const slots = [0, 1, 2].map((i) => picks[i] ?? '')
  const choose = (i: number, value: string) => {
    const next = [...slots]
    next[i] = value
    setSearch(new URLSearchParams(next.filter(Boolean).map((v) => ['d', v])))
  }
  const ready = picks.length >= 2
  const result = useApi<DriverSeason[]>(ready ? `/api/compare?${picks.map((p) => `d=${encodeURIComponent(p)}`).join('&')}` : null)
  return (
    <>
      <h1>Compare driver-seasons</h1>
      <p className="sub">Pick two or three, from any year. Gaps to teammate: negative = faster than the teammate.</p>
      <div className="controls">
        {slots.map((value, i) => <Slot key={i} value={value} seasons={seasons} year={year} onChange={(v) => choose(i, v)} />)}
      </div>
      {ready ? (
        <Loader state={result}>{() => (
          <div className="table-wrap">
            <table>
              <thead>
                <tr><th /> {result.data!.map((d) => <th key={`${d.driver_id}${d.season}`} className="left"><DriverName d={d} /> {d.season}</th>)}</tr>
              </thead>
              <tbody>
                {ROWS.map(([label, render], i) => (
                  <tr key={i}>
                    <td style={{ whiteSpace: 'pre' }}>{label}</td>
                    {result.data!.map((d) => <td key={`${d.driver_id}${d.season}`} className="left">{render(d)}</td>)}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}</Loader>
      ) : (
        <p className="sub">Choose at least two drivers above.</p>
      )}
    </>
  )
}

function Slot({ value, seasons, year, onChange }: { value: string; seasons: number[]; year: number; onChange: (v: string) => void }) {
  const [id, y] = value.split(':')
  const [season, setSeason] = useState(Number(y) || year)
  const drivers = useApi<DriverSeason[]>(`/api/seasons/${season}/drivers`)
  return (
    <span className="card" style={{ padding: 8, display: 'flex', gap: 6 }}>
      <select aria-label="Season" value={season} onChange={(e) => { setSeason(Number(e.target.value)); onChange('') }}>
        {seasons.map((s) => <option key={s} value={s}>{s}</option>)}
      </select>
      <select aria-label="Driver" value={id ?? ''} onChange={(e) => onChange(e.target.value ? `${e.target.value}:${season}` : '')}>
        <option value="">Driver…</option>
        {drivers.data?.map((d) => <option key={d.driver_id} value={d.driver_id}>{d.full_name}</option>)}
      </select>
    </span>
  )
}
