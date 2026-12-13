import { expect, test } from 'vitest'

import { pick } from './Chart'

test('the dot nearest the pointer wins, within reach, and brings dots on the same spot along', () => {
  const dots = [{ id: 'a', x: 0, y: 0 }, { id: 'b', x: 4, y: 0 }, { id: 'c', x: 30, y: 0 }]
  expect(pick(dots, 3, 1)).toEqual({ id: 'b', x: 4, y: 0, others: ['a'] }) // a is 4 px from b: same spot
  expect(pick(dots, 25, 0)?.others).toEqual([])
  expect(pick(dots, 0, 100)).toBeNull() // nothing within 40 px
})
