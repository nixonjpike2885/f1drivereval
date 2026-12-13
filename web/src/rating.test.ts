import { expect, test } from 'vitest'

import { DEFAULT_WEIGHTS, rate } from './rating'

const rows = [
  { c_quali: 1, c_results: 1, c_teammate: null },
  { c_quali: 0, c_results: 0, c_teammate: null },
  { c_quali: -1, c_results: -1, c_teammate: null },
]

test('matches the pipeline: missing or flat components count as average, result spans 0-100', () => {
  // same case as test_rate_treats_missing_component_as_average in tests/test_compute.py
  expect(rate(rows, DEFAULT_WEIGHTS).map((r) => Math.round(r * 1e9) / 1e9)).toEqual([100, 50, 0])
})

test('weights re-rank drivers and only their ratio matters', () => {
  const two = [
    { c_quali: 2, c_results: -1, c_teammate: 0 },
    { c_quali: -2, c_results: 1, c_teammate: 0 },
  ]
  expect(rate(two, { c_quali: 100, c_results: 0, c_teammate: 0 })).toEqual([100, 0])
  expect(rate(two, { c_quali: 0, c_results: 30, c_teammate: 0 })).toEqual([0, 100])
  expect(rate(two, { c_quali: 1, c_results: 3, c_teammate: 1 })).toEqual(
    rate(two, { c_quali: 10, c_results: 30, c_teammate: 10 }),
  )
})
