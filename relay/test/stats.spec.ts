import assert from 'node:assert/strict'
import { test } from 'node:test'

import { statsOf } from '../src/stats.ts'

const DAY = 86_400_000

test('people are counted once, however many places they have, and the last day by any of them', () => {
  const now = 100 * DAY
  const places = [
    { user: '1', at: now - 1 },
    { user: '1', at: now - 9 * DAY },
    { user: '1', at: now - 2 * DAY, isWeb: true as const },
    { user: '2', at: now - DAY, isWeb: true as const },
    { user: '3', at: now - DAY + 1, isWeb: true as const },
  ]
  assert.deepEqual(statsOf(places, now), { people: 3, computers: 2, webKeys: 3, lately: 2 })
  assert.deepEqual(statsOf([], now), { people: 0, computers: 0, webKeys: 0, lately: 0 })
})
