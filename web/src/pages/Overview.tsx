import type { ReactNode } from 'react'
import {
  createColumnHelper,
  createSortedRowModel,
  rowSortingFeature,
  sortFn_alphanumeric,
  tableFeatures,
  useTable,
} from '@tanstack/react-table'

import { type DriverSeason, fmt, useApi, useSeason } from '../api'
import { Delta, DriverName, Loader, Medal, TeamLink } from '../ui'

const features = tableFeatures({
  rowSortingFeature,
  sortedRowModel: createSortedRowModel(),
  sortFns: { alphanumeric: sortFn_alphanumeric },
})
const h = createColumnHelper<typeof features, DriverSeason>()
type NumKey = { [K in keyof DriverSeason]: DriverSeason[K] extends number | null ? K : never }[keyof DriverSeason]

// accessors return undefined for null so sortUndefined can keep missing values at the bottom
const stat = (key: NumKey, header: string, title: string, render: (v: number | undefined, d: DriverSeason) => ReactNode, descFirst = true) =>
  h.accessor((r) => r[key] ?? undefined, {
    id: key,
    header: () => <span title={title}>{header}</span>,
    cell: (c) => render(c.getValue(), c.row.original),
    sortUndefined: 'last',
    sortDescFirst: descFirst,
  })
const num = (key: NumKey, header: string, title: string, digits = 0, descFirst = true) =>
  stat(key, header, title, (v) => fmt(v, digits), descFirst)
/** A raw stat with its vs-car Δ beside it in one cell; sorts by the raw stat. */
const pair = (key: NumKey, dKey: NumKey, header: string, title: string, digits: number, dDigits: number, descFirst = true) =>
  stat(key, header, `${title} (Δ positive = beat the car)`, (v, d) => <>{fmt(v, digits)} <Delta v={d[dKey]} digits={dDigits} /></>, descFirst)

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
  h.accessor('team_name', { header: 'Team', sortFn: 'alphanumeric', cell: (c) => <TeamLink id={c.row.original.team_id} name={c.getValue()} /> }),
  num('starts', 'Starts', 'Races started'),
  stat('rating', 'Rating', 'Combined rating 60–100 with default weights', (v) => fmt(v, 0)),
  pair('avg_quali', 'd_quali', 'Avg quali', 'Mean qualifying position', 1, 1, false),
  pair('avg_finish', 'd_finish', 'Avg finish', 'Mean finishing position, classified finishes only', 1, 1, false),
  pair('points', 'd_points', 'Points', 'Grand Prix points as awarded (sprints left out); Δ = season points vs expected, current points system', 0, 0),
  // medal-table order: most wins first, then seconds, then thirds
  h.accessor((r) => r.wins * 1e4 + r.seconds * 100 + r.thirds, {
    id: 'medals',
    header: () => <span title="Grand Prix 1st, 2nd and 3rd places; Δ = wins vs expected">P1·P2·P3</span>,
    cell: (c) => {
      const d = c.row.original
      return <><Medal kind={1} v={d.wins} />·<Medal kind={2} v={d.seconds} />·<Medal kind={3} v={d.thirds} /> <Delta v={d.d_wins} /></>
    },
    sortDescFirst: true,
  }),
  pair('podiums', 'd_podiums', 'Podiums', 'Podium finishes', 0, 1),
  stat('poles', 'Poles', 'Fastest in qualifying; Δ = poles vs expected', (v, d) => <><Medal kind="pole" v={v} /> <Delta v={d.d_poles} /></>),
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
        Each stat has its Δ beside it: how it compares with what the car was expected to do. Positive (teal) means the
        driver got more out of the car; negative (red) means less. Click a header to sort; more stats on Compare.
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
