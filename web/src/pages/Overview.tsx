import type { ReactNode } from 'react'
import {
  createColumnHelper,
  createSortedRowModel,
  rowSortingFeature,
  sortFn_alphanumeric,
  tableFeatures,
  useTable,
} from '@tanstack/react-table'

import { type DriverSeason, fmt, signed, useApi, useSeason } from '../api'
import { Delta, DriverName, Loader, Medal } from '../ui'

const features = tableFeatures({
  rowSortingFeature,
  sortedRowModel: createSortedRowModel(),
  sortFns: { alphanumeric: sortFn_alphanumeric },
})
const h = createColumnHelper<typeof features, DriverSeason>()
type NumKey = { [K in keyof DriverSeason]: DriverSeason[K] extends number | null ? K : never }[keyof DriverSeason]

// accessors return undefined for null so sortUndefined can keep missing values at the bottom
const stat = (key: NumKey, header: string, title: string, render: (v: number | undefined) => ReactNode, descFirst = true) =>
  h.accessor((r) => r[key] ?? undefined, {
    id: key,
    header: () => <span title={title}>{header}</span>,
    cell: (c) => render(c.getValue()),
    sortUndefined: 'last',
    sortDescFirst: descFirst,
  })
const num = (key: NumKey, header: string, title: string, digits = 0, descFirst = true) =>
  stat(key, header, title, (v) => fmt(v, digits), descFirst)
const delta = (key: NumKey, title: string, digits = 1) => stat(key, 'Δ', `${title} (positive = beat the car)`, (v) => <Delta v={v} digits={digits} />)

const columns = h.columns([
  h.accessor('full_name', {
    header: 'Driver',
    sortFn: 'alphanumeric',
    cell: (c) => (
      <>
        <DriverName d={c.row.original} />
        {c.row.original.low_confidence && <span className="badge" title="Fewer than 5 starts">low confidence</span>}
      </>
    ),
  }),
  h.accessor('team_name', { header: 'Team', sortFn: 'alphanumeric' }),
  num('starts', 'Starts', 'Races started'),
  stat('rating', 'Rating', 'Combined rating 60–100 with default weights', (v) => fmt(v, 0)),
  num('avg_quali', 'Avg quali', 'Mean qualifying position', 1, false),
  delta('d_quali', 'Expected minus actual average qualifying position'),
  num('avg_grid', 'Avg grid', 'Mean grid position, penalties included', 1, false),
  num('avg_finish', 'Avg finish', 'Mean finishing position, classified finishes only', 1, false),
  delta('d_finish', 'Expected minus actual average finish'),
  num('points', 'Points', 'Grand Prix points as awarded (sprints left out)'),
  num('points_per_race', 'Pts/race', 'Points per race started', 1),
  delta('d_points_per_race', 'Points per race vs expected (current points system)'),
  stat('d_points', 'Δ season', 'Season points vs expected (current points system)', (v) => <Delta v={v} digits={0} />),
  num('wins', 'Wins', 'Race wins'),
  delta('d_wins', 'Wins vs expected'),
  // medal-table order: most wins first, then seconds, then thirds
  h.accessor((r) => r.wins * 1e4 + r.seconds * 100 + r.thirds, {
    id: 'medals',
    header: () => <span title="Grand Prix 1st, 2nd and 3rd places">P1·P2·P3</span>,
    cell: (c) => <><Medal kind={1} v={c.row.original.wins} />·<Medal kind={2} v={c.row.original.seconds} />·<Medal kind={3} v={c.row.original.thirds} /></>,
    sortDescFirst: true,
  }),
  num('podiums', 'Podiums', 'Podium finishes'),
  delta('d_podiums', 'Podiums vs expected'),
  stat('poles', 'Poles', 'Fastest in qualifying', (v) => <Medal kind="pole" v={v} />),
  delta('d_poles', 'Poles vs expected'),
  num('front_rows', 'Front rows', 'Qualified 1st or 2nd'),
  num('top10s', 'Top 10s', 'Finished in the top 10'),
  stat('positions_gained', 'Pos. gained', 'Mean grid minus finish, classified finishes only', (v) => signed(v, 1)),
  h.accessor('dnfs', {
    header: () => <span title="Did not finish: driver / mechanical / other or unclear">DNFs (D·M·O)</span>,
    cell: (c) => {
      const d = c.row.original
      return <>{d.dnfs} <span className="small">({d.dnf_driver}·{d.dnf_mech}·{d.dnf_other})</span></>
    },
    sortDescFirst: true,
  }),
])

export default function Overview() {
  const { year } = useSeason()
  const drivers = useApi<DriverSeason[]>(`/api/seasons/${year}/drivers`)
  return (
    <>
      <h1>{year} season overview</h1>
      <p className="sub">
        Raw stats beside the same stats measured against each car's expected result. Positive Δ (teal) means the driver
        got more out of the car than expected; negative (red) means less. Click a header to sort.
      </p>
      <Loader state={drivers}>{() => <DriverTable data={drivers.data!} />}</Loader>
    </>
  )
}

function DriverTable({ data }: { data: DriverSeason[] }) {
  const table = useTable({ features, columns, data, initialState: { sorting: [{ id: 'points', desc: true }] } })
  return (
    <div className="table-wrap">
      <table>
        <thead>
          {table.getHeaderGroups().map((group) => (
            <tr key={group.id}>
              {group.headers.map((header) => {
                const sorted = header.column.getIsSorted()
                return (
                  <th key={header.id} aria-sort={sorted ? (sorted === 'asc' ? 'ascending' : 'descending') : undefined}>
                    <button onClick={header.column.getToggleSortingHandler()}>
                      <table.FlexRender header={header} />
                      {sorted === 'asc' ? ' ▲' : sorted === 'desc' ? ' ▼' : ''}
                    </button>
                  </th>
                )
              })}
            </tr>
          ))}
        </thead>
        <tbody>
          {table.getRowModel().rows.map((row) => (
            <tr key={row.id} className={row.original.low_confidence ? 'low' : ''}>
              {row.getAllCells().map((cell) => (
                <td key={cell.id}>
                  <table.FlexRender cell={cell} />
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
