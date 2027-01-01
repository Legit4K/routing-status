import assert from 'node:assert/strict'
import { test } from 'node:test'

import { judge, readEffort } from '../../hooks/effort.ts'
import { learn, look, NEW, settle, step, type Far, type Track } from '../../hooks/rules.ts'

test('the effort number is read from a bare or a wordy answer', () => {
  assert.equal(readEffort('25'), 25)
  assert.equal(readEffort('The reasoning effort setting for this conversation is **30**.'), 30)
  assert.equal(readEffort("My effort is **max**. It's a label, so I don't have a number."), null)
  assert.equal(readEffort('claude-opus-5-5 at 2026-12-31'), null)
})

test('an answer counts once the same pair of numbers came back twice', () => {
  assert.equal(judge([[25, 40]]), null)
  assert.equal(judge([[40, 40]]), null)
  assert.deepEqual(judge([[25, 40], [25, 40]]), { verdict: 'routed', effort: 25, standard: 40 })
  assert.deepEqual(judge([[40, 40], [40, 40]]), { verdict: 'same', effort: 40, standard: 40 })
  assert.equal(judge([[40, 40], [25, 40]]), null) // one misread: another pair decides
  assert.deepEqual(judge([[40, 40], [25, 40], [25, 40]]), { verdict: 'routed', effort: 25, standard: 40 })
  assert.equal(judge([[null, 40], [null, 40], [null, null]]), null)
  assert.deepEqual(judge([[null, 40], [40, 40], [25, 40], [19, 40]]), { verdict: 'unclear' })
})

const A = 'aaaaaaaaaaaaaaaa'
const B = 'bbbbbbbbbbbbbbbb'
const MIN = 60_000
const HOUR = 60 * MIN
const ROUTED = { verdict: 'routed', effort: 25, standard: 40 } as const
const SAME = { verdict: 'same', effort: 40, standard: 40 } as const
const TO = { routed: true, standard: true }
const M = 'claude-opus-5-5'
const events = (t: Track) => t.queue.map(a => `${a.event} ${a.id}`)

test('a new ID is tested, and an alert goes out only when the number differs', () => {
  assert.equal(step(NEW, A, 0), 'test')
  assert.deepEqual(events(settle(NEW, M, A, SAME, 0, TO)), [])
  const routed = settle(NEW, M, A, ROUTED, 0, TO)
  assert.deepEqual(events(routed), [`routed ${A}`])
  assert.equal(step(routed, A, HOUR), 'nothing')
})

test('a re-test after 6 hours: still routed says nothing, dropped says back to standard', () => {
  const routed = { ...settle(NEW, M, A, ROUTED, 0, TO), queue: [] }
  assert.equal(step(routed, A, 6 * HOUR), 'test')
  assert.deepEqual(events(settle(routed, M, A, ROUTED, 6 * HOUR, TO)), [])
  const dropped = settle(routed, M, A, SAME, 6 * HOUR, TO)
  assert.equal(dropped.state, 'standard')
  assert.deepEqual(events(dropped), [`standard ${A}`])
})

test('an unclear test changes nothing and is repeated after 30 minutes', () => {
  const routed = { ...settle(NEW, M, A, ROUTED, 0, TO), queue: [] }
  const after = settle(routed, M, A, { verdict: 'unclear' }, 6 * HOUR, TO)
  assert.deepEqual([after.state, after.queue.length], ['routed', 0])
  assert.equal(step(after, A, 6 * HOUR + 29 * MIN), 'nothing')
  assert.equal(step(after, A, 6 * HOUR + 30 * MIN), 'test')
})

test('another ID is a new routing, with one alert', () => {
  const routed = { ...settle(NEW, M, A, ROUTED, 0, TO), queue: [] }
  assert.equal(step(routed, B, MIN), 'test')
  assert.deepEqual(events(settle(routed, M, B, ROUTED, MIN, TO)), [`routed ${B}`])
})

test('the ID must stay away for most of a minute before it counts as gone', () => {
  const routed = { ...settle(NEW, M, A, ROUTED, 0, TO), queue: [] }
  assert.equal(step(routed, null, MIN), 'miss')
  const missed = settle(routed, M, null, null, MIN, TO)
  assert.deepEqual([missed.state, missed.missingSince, missed.queue.length], ['routed', MIN, 0])
  assert.equal(step(missed, null, MIN + 1_000), 'nothing') // another session a second later
  assert.equal(step(missed, A, 2 * MIN), 'back')
  assert.equal(settle(missed, M, A, null, 2 * MIN, TO).missingSince, undefined)
  assert.equal(step(missed, null, 2 * MIN), 'gone')
  const gone = settle(missed, M, null, null, 2 * MIN, TO)
  assert.deepEqual([gone.state, events(gone)], ['standard', [`standard ${A}`]])
})

test('the same ID coming back is a new routing and is tested again', () => {
  const routed = { ...settle(NEW, M, A, ROUTED, 0, TO), queue: [] }
  const gone = settle(settle(routed, M, null, null, MIN, TO), M, null, null, 2 * MIN, TO)
  assert.equal(step(gone, A, 3 * MIN), 'test')
  assert.deepEqual(events(settle({ ...gone, queue: [] }, M, A, ROUTED, 3 * MIN, TO)), [`routed ${A}`])
})

test('nobody to mention yet: a routing waits for a sign-in, unless it ends before', () => {
  const unknown = { routed: true, standard: false }
  const waiting = settle(NEW, M, A, ROUTED, 0, unknown)
  assert.deepEqual(events(waiting), [`routed ${A}`])
  const missed = settle(waiting, M, null, null, MIN, unknown)
  assert.deepEqual(events(missed), [`routed ${A}`])
  assert.deepEqual(events(settle(missed, M, null, null, 2 * MIN, unknown)), [])
  // Another one in its place: the newest alone.
  assert.deepEqual(events(settle(waiting, M, B, ROUTED, MIN, unknown)), [`routed ${B}`])
})

test('no relay: no alert is queued', () => {
  assert.deepEqual(settle(NEW, M, A, ROUTED, 0, { routed: false, standard: false }).queue, [])
})

// ---- the web, seen from the terminal

const FAR: Far = { queue: [] }
const news = (f: Far) => f.queue.map(a => `${a.surface} ${a.event} ${a.id}`)

test('a web ID is tested once, and only another number is proof', () => {
  assert.equal(look(undefined, null, 0), 'nothing')
  assert.equal(look(undefined, A, 0), 'test')
  const routed = learn(FAR, M, A, ROUTED, 0)
  assert.deepEqual(news(routed), [`web routed ${A}`])
  assert.equal(look(routed.seen, A, 100 * HOUR), 'nothing')
  const same = learn(FAR, M, A, SAME, 0)
  assert.deepEqual(news(same), [])
  assert.equal(look(same.seen, A, 100 * HOUR), 'nothing')
  assert.equal(look(same.seen, B, MIN), 'test')
  const unclear = learn(FAR, M, A, { verdict: 'unclear' }, 0)
  assert.deepEqual(news(unclear), [])
  assert.deepEqual([look(unclear.seen, A, 29 * MIN), look(unclear.seen, A, 30 * MIN)], ['nothing', 'test'])
})

test('a web ID that the relay knows to be routed is no news', () => {
  const known = learn(FAR, M, A, 'known', 0)
  assert.deepEqual(news(known), [])
  assert.equal(look(known.seen, A, HOUR), 'nothing')
})

test('a web ID must stay away as well before it is gone', () => {
  const { seen } = learn(FAR, M, A, SAME, 0)
  assert.equal(look(seen, null, MIN), 'miss')
  const missed = { ...seen!, missingSince: MIN }
  assert.equal(look(missed, null, MIN + 1_000), 'nothing')
  assert.equal(look(missed, A, 2 * MIN), 'back')
  assert.equal(look(missed, B, 2 * MIN), 'test')
  assert.equal(look(missed, null, 2 * MIN), 'gone')
})
