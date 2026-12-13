import { Link } from 'react-router'

import { type Team, type TeammatePair, fmt, useApi, useSeason } from '../api'
import { Loader, Swatch, TeamLink } from '../ui'

export default function Teammates() {
  const { year } = useSeason()
  const teams = useApi<Team[]>(`/api/seasons/${year}/teams`)
  const pairs = useApi<TeammatePair[]>(`/api/seasons/${year}/teammates`)
  const both = { data: teams.data && pairs.data, loading: teams.loading || pairs.loading, error: teams.error ?? pairs.error }
  return (
    <>
      <h1>{year} teammate battles</h1>
      <p className="sub">
        Same car, so the cleanest comparison there is. Only races both drivers started count; the race head-to-head
        leaves out races where either car broke down. Teams run fastest car first.
      </p>
      <Loader state={both}>{() => (
        <div className="pairs">
          {teams.data!.map((t) => (
            <div className="card" key={t.team_id}>
              <h2 style={{ marginTop: 0 }}><Swatch colour={t.colour} /><TeamLink id={t.team_id} name={t.name} /></h2>
              <p className="small">average car pace rank {fmt(t.avg_pace_rank, 1)}</p>
              {pairs.data!.filter((p) => p.team_id === t.team_id).map((p) => (
                <Pair key={`${p.driver_id}-${p.teammate_id}`} p={p} />
              ))}
            </div>
          ))}
        </div>
      )}</Loader>
    </>
  )
}

function Pair({ p }: { p: TeammatePair }) {
  // put the driver who won more qualifying battles on the left; gaps are stored from driver_id's side
  const flip = p.quali_won * 2 < p.quali_total
  const [a, b] = flip ? [p.teammate_id, p.driver_id] : [p.driver_id, p.teammate_id]
  const side = (won: number, total: number) => (flip ? [total - won, won] : [won, total - won])
  const sign = flip ? -1 : 1
  return (
    <div className="pair">
      <div className="row">
        <strong><Link to={`/driver/${a}/${p.season}`}>{a.toUpperCase()}</Link></strong>
        <span className="small">{p.races} races together</span>
        <strong><Link to={`/driver/${b}/${p.season}`}>{b.toUpperCase()}</Link></strong>
      </div>
      <H2H label="Qualifying" counts={side(p.quali_won, p.quali_total)} />
      <H2H label="Race" counts={side(p.race_won, p.race_total)} />
      <div className="small">Median qualifying gap: {gapText(a, b, p.quali_gap_pct == null ? null : sign * p.quali_gap_pct)}</div>
    </div>
  )
}

/** Thin segmented bar: left driver's wins, then the right driver's; the counts sit at the matching ends. */
function H2H({ label, counts: [a, b] }: { label: string; counts: number[] }) {
  return (
    <div style={{ marginTop: 8 }}>
      <div className="row"><strong>{a}</strong><span className="small">{label}</span><strong>{b}</strong></div>
      <div className="seg" role="img" aria-label={`${label} head-to-head ${a} to ${b}`}>
        {a > 0 && <span style={{ flex: a, background: 'var(--s1)' }} />}
        {b > 0 && <span style={{ flex: b, background: 'var(--s2)' }} />}
        {a + b === 0 && <span style={{ flex: 1, background: 'var(--grid)' }} />}
      </div>
    </div>
  )
}

function gapText(a: string, b: string, gap: number | null) {
  if (gap == null) return 'no shared session'
  if (Math.abs(gap) < 0.005) return 'level'
  return `${(gap < 0 ? a : b).toUpperCase()} faster by ${Math.abs(gap).toFixed(2)}%`
}
