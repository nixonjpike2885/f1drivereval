import { expect, test } from 'vitest'

import { careerRating, DEFAULT_WEIGHTS, rate } from './rating'

const rows = [
  { c_quali: 1, c_results: 1, c_teammate: null },
  { c_quali: 0, c_results: 0, c_teammate: null },
  { c_quali: -1, c_results: -1, c_teammate: null },
]

test('matches the pipeline: missing or flat components count as average, result spans 60-100', () => {
  // same case as test_rate_treats_missing_component_as_average in tests/test_compute.py
  expect(rate(rows, DEFAULT_WEIGHTS).map((r) => Math.round(r * 1e9) / 1e9)).toEqual([100, 80, 60])
})

test('weights re-rank drivers and only their ratio matters', () => {
  const two = [
    { c_quali: 2, c_results: -1, c_teammate: 0 },
    { c_quali: -2, c_results: 1, c_teammate: 0 },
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
