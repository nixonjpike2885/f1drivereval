import { useState } from 'react'
import { Link } from 'react-router'

import { type DriverSeason, fmt, useApi } from '../api'
import { type Career, careers, MIN_CAREER_STARTS } from '../rating'
import { DriverName, Loader, Medal } from '../ui'

// rating keeps careers()'s order (enough starts first); the rest sort every driver, highest first
const SORTS = {
  rating: { label: 'Career rating', by: null },
  seasons: { label: 'Seasons', by: (c: Career) => c.seasons },
  starts: { label: 'Starts', by: (c: Career) => c.starts },
  medals: { label: 'P1·P2·P3', by: (c: Career) => c.wins * 1e6 + c.seconds * 1e3 + c.thirds },
  poles: { label: 'Poles', by: (c: Career) => c.poles },
} as const
type Sort = keyof typeof SORTS

export default function Leaderboard() {
  const all = useApi<DriverSeason[]>('/api/driver-seasons')
  const [sort, setSort] = useState<Sort>('rating')
  const head = (key: Sort, title?: string) => (
    <th title={title} aria-sort={sort === key ? 'descending' : undefined}>
      <button onClick={() => setSort(key)}>{SORTS[key].label}{sort === key ? ' ▼' : ''}</button>
    </th>
  )
  return (
    <>
      <h1>All-time leaderboard</h1>
      <p className="sub">
        Career rating = each season's rating, weighted by starts. Drivers with fewer than {MIN_CAREER_STARTS} starts are
        listed at the bottom, unranked. A season's rating ranks a driver against that year's grid, so this shows how
        high each driver usually stood, not a fixed skill score. Click a header to sort.
      </p>
      <Loader state={all}>{() => {
        const by = SORTS[sort].by
        const rows = careers(all.data!)
        if (by) rows.sort((a, b) => by(b) - by(a))
        return (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>#</th><th className="left">Driver</th>{head('seasons')}{head('starts')}{head('rating')}
                  <th title="Highest-rated season with 5 or more starts">Best season</th>
                  {head('medals', 'Grand Prix 1st, 2nd and 3rd places; sorts by wins, then seconds, then thirds')}{head('poles')}
                </tr>
              </thead>
              <tbody>
                {rows.map((c, i) => {
                  const ranked = c.starts >= MIN_CAREER_STARTS
                  return (
                    <tr key={c.latest.driver_id} className={ranked ? '' : 'low'}>
                      <td>{ranked || by ? i + 1 : ''}</td>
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
        )
      }}</Loader>
    </>
  )
}
