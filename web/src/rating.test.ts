import { expect, test } from 'vitest'

import type { DriverSeason } from './api'
import { careerRating, careers, DEFAULT_WEIGHTS, rate } from './rating'

const rows = [
  { c_quali: 1, c_results: 1, c_teammate: null, starts: 10 },
  { c_quali: 0, c_results: 0, c_teammate: null, starts: 10 },
  { c_quali: -1, c_results: -1, c_teammate: null, starts: 10 },
]

test('matches the pipeline: missing or flat components count as average, result spans 60-100', () => {
  // same case as test_rate_treats_missing_component_as_average in tests/test_compute.py
  expect(rate(rows, DEFAULT_WEIGHTS).map((r) => Math.round(r * 1e9) / 1e9)).toEqual([100, 80, 60])
})

test('a stand-in does not set the scale and can rate below 60', () => {
  // same case as test_rate_scale_is_set_by_regulars in tests/test_compute.py
  const got = rate([...rows, { c_quali: -3, c_results: -3, c_teammate: null, starts: 1 }], DEFAULT_WEIGHTS)
  expect(got.slice(0, 3).map((r) => Math.round(r * 1e9) / 1e9)).toEqual([100, 80, 60])
  expect(Math.round(got[3] * 1e9) / 1e9).toBe(20)
})

test('weights re-rank drivers and only their ratio matters', () => {
  const two = [
    { c_quali: 2, c_results: -1, c_teammate: 0, starts: 10 },
    { c_quali: -2, c_results: 1, c_teammate: 0, starts: 10 },
  ]
  expect(rate(two, { c_quali: 100, c_results: 0, c_teammate: 0 })).toEqual([100, 60])
  expect(rate(two, { c_quali: 0, c_results: 30, c_teammate: 0 })).toEqual([60, 100])
  expect(rate(two, { c_quali: 1, c_results: 3, c_teammate: 1 })).toEqual(
    rate(two, { c_quali: 10, c_results: 30, c_teammate: 10 }),
  )
})

test('career rating weights each season by starts and skips unrated ones', () => {
  expect(careerRating([{ rating: 90, starts: 20 }, { rating: 30, starts: 4 }, { rating: null, starts: 22 }])).toBe(80)
  expect(careerRating([])).toBeNull()
})

test('leaderboard ranks drivers with enough starts first, then the rest', () => {
  const s = (driver_id: string, season: number, rating: number, starts: number, wins = 0) =>
    ({ driver_id, season, rating, starts, wins, seconds: 0, thirds: 0, poles: 0, low_confidence: starts < 5 }) as DriverSeason
  const got = careers([s('ham', 2025, 80, 30, 1), s('ham', 2026, 90, 30, 2), s('sub', 2026, 99, 3), s('nor', 2026, 85, 55)])
  expect(got.map((c) => [c.latest.driver_id, c.starts, c.rating, c.wins])).toEqual([
    ['ham', 60, 85, 3], ['nor', 55, 85, 0], ['sub', 3, 99, 0],
  ])
  expect(got[0].best?.season).toBe(2026)
  expect(got[2].best).toBeUndefined()
})
