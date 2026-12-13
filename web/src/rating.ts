import type { DriverSeason } from './api'

// Same maths as rate() in pipeline/compute.py; default weights match RATING_WEIGHTS there.
export const COMPONENTS = [
  { key: 'c_quali', label: 'Qualifying vs car', weight: 35, help: 'Δ average qualifying position' },
  { key: 'c_results', label: 'Results vs car', weight: 40, help: 'Δ points per race' },
  { key: 'c_teammate', label: 'Teammate', weight: 25, help: 'median qualifying gap to teammate' },
] as const

/** The season's lowest-rated driver gets this, the best 100 (game-style scale). Same as RATING_FLOOR in compute.py. */
export const RATING_FLOOR = 60

export type ComponentKey = (typeof COMPONENTS)[number]['key']
export type Weights = Record<ComponentKey, number>
export const DEFAULT_WEIGHTS = Object.fromEntries(COMPONENTS.map((c) => [c.key, c.weight])) as Weights

/** Mean of a driver's season ratings weighted by starts, so a short stand-in season counts for little. */
export function careerRating(seasons: Array<{ rating: number | null; starts: number }>): number | null {
  const rated = seasons.filter((s) => s.rating != null && s.starts > 0)
  const starts = rated.reduce((a, s) => a + s.starts, 0)
  return starts ? rated.reduce((a, s) => a + s.rating! * s.starts, 0) / starts : null
}

/** Fewer career starts than this and a driver is listed on the leaderboard but not ranked. */
export const MIN_CAREER_STARTS = 20

export interface Career {
  latest: DriverSeason; first: number; seasons: number; starts: number
  wins: number; seconds: number; thirds: number; poles: number; rating: number | null; best?: DriverSeason
}

/** One row per driver across all seasons: ranked drivers by career rating, then the rest. */
export function careers(rows: DriverSeason[]): Career[] {
  const by = new Map<string, DriverSeason[]>()
  rows.forEach((r) => by.set(r.driver_id, [...(by.get(r.driver_id) ?? []), r]))
  const sum = (ss: DriverSeason[], k: 'starts' | 'wins' | 'seconds' | 'thirds' | 'poles') => ss.reduce((a, s) => a + s[k], 0)
  const out = [...by.values()].map((ss): Career => {
    ss.sort((a, b) => a.season - b.season)
    const rated = ss.filter((s) => s.rating != null && !s.low_confidence)
    return {
      latest: ss[ss.length - 1], first: ss[0].season, seasons: ss.length, starts: sum(ss, 'starts'),
      wins: sum(ss, 'wins'), seconds: sum(ss, 'seconds'), thirds: sum(ss, 'thirds'), poles: sum(ss, 'poles'),
      rating: careerRating(ss), best: rated.reduce<DriverSeason | undefined>((b, s) => (!b || s.rating! > b.rating! ? s : b), undefined),
    }
  })
  const key = (c: Career) => (c.starts >= MIN_CAREER_STARTS ? 1000 : 0) + (c.rating ?? 0)
  return out.sort((a, b) => key(b) - key(a))
}

/** z-score each component across the season's drivers (missing = average), weighted sum, rescaled to RATING_FLOOR–100. */
export function rate(rows: Array<Record<ComponentKey, number | null>>, weights: Weights): number[] {
  const z = {} as Record<ComponentKey, number[]>
  for (const { key } of COMPONENTS) {
    const vals = rows.map((r) => r[key]).filter((v): v is number => v != null)
    const mean = vals.reduce((a, b) => a + b, 0) / vals.length
    const sd = Math.sqrt(vals.reduce((a, b) => a + (b - mean) ** 2, 0) / vals.length)
    z[key] = rows.map((r) => (r[key] == null || !sd ? 0 : (r[key]! - mean) / sd))
  }
  const score = rows.map((_, i) => COMPONENTS.reduce((s, { key }) => s + weights[key] * z[key][i], 0))
  const lo = Math.min(...score)
  const hi = Math.max(...score)
  return score.map((s) => (hi > lo ? RATING_FLOOR + ((100 - RATING_FLOOR) * (s - lo)) / (hi - lo) : (RATING_FLOOR + 100) / 2))
}
