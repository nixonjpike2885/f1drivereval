// Same maths as rate() in pipeline/compute.py; default weights match RATING_WEIGHTS there.
export const COMPONENTS = [
  { key: 'c_quali', label: 'Qualifying vs car', weight: 35, help: 'Δ average qualifying position' },
  { key: 'c_results', label: 'Results vs car', weight: 40, help: 'Δ points per race' },
  { key: 'c_teammate', label: 'Teammate', weight: 25, help: 'median qualifying gap to teammate' },
] as const

export type ComponentKey = (typeof COMPONENTS)[number]['key']
export type Weights = Record<ComponentKey, number>
export const DEFAULT_WEIGHTS = Object.fromEntries(COMPONENTS.map((c) => [c.key, c.weight])) as Weights

/** z-score each component across the season's drivers (missing = average), weighted sum, rescaled to 0–100. */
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
  return score.map((s) => (hi > lo ? (100 * (s - lo)) / (hi - lo) : 50))
}
