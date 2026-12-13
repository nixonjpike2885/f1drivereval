import { Link } from 'react-router'

import { type DriverSeason, fmt, useApi } from '../api'
import { careers, MIN_CAREER_STARTS } from '../rating'
import { DriverName, Loader, Medal } from '../ui'

export default function Leaderboard() {
  const all = useApi<DriverSeason[]>('/api/driver-seasons')
  return (
    <>
      <h1>All-time leaderboard</h1>
      <p className="sub">
        Career rating = each season's rating, weighted by starts. Drivers with fewer than {MIN_CAREER_STARTS} starts are
        listed at the bottom, unranked. A season's rating ranks a driver against that year's grid, so this shows how
        high each driver usually stood, not a fixed skill score.
      </p>
      <Loader state={all}>{() => (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>#</th><th className="left">Driver</th><th>Seasons</th><th>Starts</th><th>Career rating</th>
                <th title="Highest-rated season with 5 or more starts">Best season</th>
                <th title="Grand Prix 1st, 2nd and 3rd places">P1·P2·P3</th><th>Poles</th>
              </tr>
            </thead>
            <tbody>
              {careers(all.data!).map((c, i) => {
                const ranked = c.starts >= MIN_CAREER_STARTS
                return (
                  <tr key={c.latest.driver_id} className={ranked ? '' : 'low'}>
                    <td>{ranked ? i + 1 : ''}</td>
                    <td className="left"><DriverName d={c.latest} /></td>
                    <td>{c.first === c.latest.season ? c.first : `${c.first}–${c.latest.season}`} <span className="small">({c.seasons})</span></td>
                    <td>{c.starts}</td>
                    <td><strong>{fmt(c.rating, 0)}</strong></td>
                    <td>{c.best ? <><Link to={`/driver/${c.best.driver_id}/${c.best.season}`}>{c.best.season}</Link> {fmt(c.best.rating, 0)}</> : '–'}</td>
                    <td><Medal kind={1} v={c.wins} />·<Medal kind={2} v={c.seconds} />·<Medal kind={3} v={c.thirds} /></td>
                    <td><Medal kind="pole" v={c.poles} /></td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}</Loader>
    </>
  )
}
