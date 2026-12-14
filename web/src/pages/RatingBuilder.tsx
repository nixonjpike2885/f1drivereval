import { useState } from 'react'

import { type DriverSeason, useApi, useSeason } from '../api'
import { COMPONENTS, DEFAULT_WEIGHTS, rate, RATING_FLOOR, type Weights } from '../rating'
import { Delta, DriverName, Loader, TeamLink } from '../ui'

const DIGITS = { c_quali: 2, c_results: 2, c_teammate: 3 }

export default function RatingBuilder() {
  const { year } = useSeason()
  const drivers = useApi<DriverSeason[]>(`/api/seasons/${year}/drivers`)
  const [weights, setWeights] = useState<Weights>(DEFAULT_WEIGHTS)
  const total = Object.values(weights).reduce((a, b) => a + b, 0)
  return (
    <>
      <h1>{year} rating builder</h1>
      <p className="sub">
        Each part is turned into a z-score across this season's drivers, weighted, then scaled so the best driver is
        100 and the worst 60. Move a slider and the ranking re-sorts.
      </p>
      <div className="card" style={{ marginBottom: 16 }}>
        {COMPONENTS.map(({ key, label, help }) => (
          <label className="slider" key={key} title={help}>
            <span>{label}<br /><span className="small">{help}</span></span>
            <input type="range" min={0} max={100} step={5} value={weights[key]}
              onChange={(e) => setWeights({ ...weights, [key]: Number(e.target.value) })} />
            <span>{total ? Math.round((100 * weights[key]) / total) : 0}%</span>
          </label>
        ))}
        <button className="toggle" onClick={() => setWeights(DEFAULT_WEIGHTS)}>Reset to 35 / 40 / 25</button>
      </div>
      <Loader state={drivers}>{() => {
        const rows = drivers.data!
        const ratings = rate(rows, weights)
        const ranked = rows.map((d, i) => ({ d, r: ratings[i] })).sort((a, b) => b.r - a.r)
        return (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>#</th><th className="left">Driver</th><th className="left">Team</th><th className="left">Rating</th>
                  {COMPONENTS.map((c) => <th key={c.key} title={c.help}>{c.label}</th>)}
                </tr>
              </thead>
              <tbody>
                {ranked.map(({ d, r }, i) => (
                  <tr key={d.driver_id} className={d.low_confidence ? 'low' : ''}>
                    <td>{i + 1}</td>
                    <td className="left">
                      <DriverName d={d} />
                      {d.low_confidence && <span className="badge" title="Fewer than 5 starts">low confidence</span>}
                    </td>
                    <td className="left"><TeamLink id={d.team_id} name={d.team_name} /></td>
                    <td className="left">
                      <span className="bar-track"><span className={`bar-fill ${d.low_confidence ? 'low' : ''}`}
                        style={{ display: 'block', width: `${Math.max(0, (100 * (r - RATING_FLOOR)) / (100 - RATING_FLOOR))}%` }} /></span>{' '}
                      {Math.round(r)}
                    </td>
                    {COMPONENTS.map((c) => <td key={c.key}><Delta v={d[c.key]} digits={DIGITS[c.key]} /></td>)}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )
      }}</Loader>
    </>
  )
}
