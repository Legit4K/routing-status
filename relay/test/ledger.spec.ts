import assert from 'node:assert/strict'
import { test } from 'node:test'

import { DAY, decide, EMPTY, isAnyoneRouted, parseReport, routedOnWeb, withProfiles } from '../src/ledger.ts'
import type { Options, Recent, Report, Sender } from '../src/ledger.ts'

const T0 = Date.UTC(2026, 11, 31, 12)
const MIN = 1 / 1440
const A = 'aaaaaaaaaaaaaaaa'
const B = 'bbbbbbbbbbbbbbbb'
const on = (id = A, model = 'claude-opus-5-5'): Report => ({ event: 'routed', model, id, effort: 25, standard: 40 })
const off = (id = A): Report => ({ ...on(id), event: 'standard' })
const web = (report: Report): Report => ({ ...report, surface: 'web' })
const OWNER: Sender = { isOwner: true, hasKey: true, user: '1' }
const ANN: Sender = { isOwner: false, user: '2' }
const BEN: Sender = { isOwner: false, user: '3' }
const NOBODY: Sender = { isOwner: false }
const OPTIONS: Options = { mode: 'mention', userCap: 4 }

/** Runs reports in order, keeping the memory; says for each what was posted and who was pinged. */
function play(steps: [day: number, Report, Sender][], options = OPTIONS): string[] {
  let ledger = EMPTY
  const recent: Record<string, Recent | undefined> = {}
  return steps.map(([at, report, who]) => {
    const key = who.user ?? (who.isOwner ? 'owner' : '-')
    const d = decide(ledger, recent[key], report, T0 + at * DAY, who, options)
    ledger = d.ledger
    if (d.recent) recent[key] = d.recent
    return d.post ? ['post', ...(d.role ? ['role'] : []), ...(d.mention ? ['person'] : [])].join('+') : d.reason
  })
}

test('the role is for the owner alone: pinged with them when routed, never when de-routed', () => {
  assert.deepEqual(play([[0, on(), ANN], [0, on(), OWNER], [1, off(), OWNER]]), [
    'post+person', 'post+role+person', 'post+person',
  ])
})

/** Which of the reports are the first routing of their class in a while, whoever it is about. */
function firsts(steps: [day: number, Report, Sender][]): boolean[] {
  let ledger = EMPTY
  const recent: Record<string, Recent | undefined> = {}
  return steps.map(([at, report, who]) => {
    const key = who.user ?? '-'
    const d = decide(ledger, recent[key], report, T0 + at * DAY, who, OPTIONS)
    ledger = d.ledger
    if (d.recent) recent[key] = d.recent
    return d.isFirst
  })
}

test('the first routing of a class is the one after 7 days without any, for anyone signed in and on any surface', () => {
  const sonnet = on(B, 'claude-sonnet-5-6')
  assert.deepEqual(firsts([[0, on(), BEN], [0, on(), ANN], [1, on(B), OWNER], [1, sonnet, BEN], [2, web(sonnet), OWNER]]), [
    true, false, false, true, false,
  ])
  assert.deepEqual(firsts([[0, on(), ANN], [6, on(B), BEN], [12, on(), OWNER], [19.1, on(B), OWNER]]), [true, false, false, true])
})

test('a class that version 2.4 remembered a routing in is not new', () => {
  const { active: _, ...rest } = EMPTY
  const old = { ...rest, variants: { [`opus/${A}`]: T0 } }
  assert.equal(decide(old, undefined, on(B), T0 + DAY, BEN, OPTIONS).isFirst, false)
  assert.equal(decide(old, undefined, on(B), T0 + 8 * DAY, BEN, OPTIONS).isFirst, true)
})

test('a class was routed until the last one was de-routed, and a de-routing or a test is never the first', () => {
  const check: Report = { ...on(), event: 'test' }
  assert.deepEqual(firsts([[0, check, OWNER], [0, on(), ANN], [20, off(), ANN], [26, on(B), BEN], [40, off(B), BEN]]), [
    false, true, false, false, false,
  ])
  assert.deepEqual(firsts([[0, on(), ANN], [20, off(), ANN], [27.1, on(B), BEN]]), [true, false, true])
})

test('someone still routed since long ago counts, in the terminal or on the web, while they are around', () => {
  const after = (...reports: Report[]) => reports.reduce<Recent>((r, x) => decide(EMPTY, r, x, T0, ANN, OPTIONS).recent!, { models: {}, day: 0, posts: 0 })
  const still = (recent: Recent, at = 20, user = '2') =>
    isAnyoneRouted([['2', recent]], [{ user, at: T0 + at * DAY }, { user: '2', at: T0 }], 'claude-opus-5-5', T0 + 21 * DAY)
  assert.equal(still(after(on())), true)
  assert.equal(still(after(web(on()))), true)
  assert.equal(still(after(on(), off())), false)
  assert.equal(still(after(on(A, 'claude-opus-5-6'))), false) // another version of the class
  assert.equal(still(after(on()), 13), false) // not heard of for more than 7 days
  assert.equal(still(after(on()), 20, '3'), false) // that was somebody else
})

test('the role rests for 7 days per class, counting only the owner’s own routings', () => {
  assert.deepEqual(
    play([[0, on(), OWNER], [2, on(B), OWNER], [3, on(A, 'claude-sonnet-5-5'), OWNER], [8, on(), ANN], [9.1, on(), OWNER]]),
    ['post+role+person', 'post+person', 'post+role+person', 'post+person', 'post+role+person'],
  )
})

test('several classes at once: one role ping for all of them, and each has had its ping', () => {
  const sonnet = on(B, 'claude-sonnet-5-6')
  const fable = on(B, 'claude-fable-5-2')
  assert.deepEqual(play([[0, on(), OWNER], [MIN, fable, OWNER], [2 * MIN, sonnet, OWNER], [1, { ...sonnet, id: A }, OWNER]]), [
    'post+role+person', 'post+person', 'post+person', 'post+person',
  ])
  // Later the same day it is other news, and worth its own ping.
  assert.deepEqual(play([[0, on(), OWNER], [0.5, sonnet, OWNER]]), ['post+role+person', 'post+role+person'])
})

test('everyone signed in hears each time about themselves, whoever was routed before', () => {
  assert.deepEqual(play([[0, on(), ANN], [0, on(), BEN], [1, off(), ANN], [2, on(), ANN]]), Array(4).fill('post+person'))
})

test('the same news about the same person is said once, however many computers they have', () => {
  assert.deepEqual(play([[0, on(), ANN], [2 * MIN, on(), ANN], [3 * MIN, off(), ANN], [4 * MIN, on(), ANN]]), [
    'post+person', 'repeat', 'post+person', 'post+person',
  ])
  // A second computer that is switched on hours or days later finds the same.
  assert.deepEqual(play([[0, on(), OWNER], [MIN, on(), OWNER], [0.5, on(), OWNER], [3, on(), OWNER]]), ['post+role+person', 'repeat', 'repeat', 'repeat'])
  // News about another model in between does not make it new.
  assert.deepEqual(play([[0, on(), ANN], [MIN, on(B, 'claude-sonnet-5-6'), ANN], [2 * MIN, on(), ANN]]), ['post+person', 'post+person', 'repeat'])
})

test('a computer that slept through a routing does not say again that an older one has ended', () => {
  assert.deepEqual(play([[0, on(), ANN], [1, on(B), ANN], [2, off(B), ANN], [3, off(A), ANN], [4, on(A), ANN]]), [
    'post+person', 'post+person', 'post+person', 'repeat', 'post+person',
  ])
})

test('one person has a daily limit; the owner has none', () => {
  const flips = (who: Sender) => play(Array.from({ length: 6 }, (_, i) => [i * MIN, i % 2 ? off() : on(), who]))
  assert.deepEqual(flips(ANN).map(r => r.startsWith('post')), [true, true, true, true, false, false])
  assert.equal(flips(ANN)[4], 'daily-cap')
  assert.equal(flips(OWNER).every(r => r.startsWith('post')), true)
})

test('not signed in: nothing is posted and nothing is remembered, since anyone can send such a report', () => {
  assert.deepEqual(play([[0, on(), NOBODY], [0, off(), NOBODY], [0, web(on()), NOBODY]]), Array(3).fill('not-signed-in'))
  const d = decide(EMPTY, undefined, on(), T0, NOBODY, OPTIONS)
  assert.deepEqual([d.ledger, d.recent], [EMPTY, undefined])
})

test('the modes: post drops the mention, off drops the post, and the owner is not affected', () => {
  const steps: [number, Report, Sender][] = [[0, on(), ANN], [0, on(B), BEN], [0, on(), OWNER]]
  assert.deepEqual(play(steps, { ...OPTIONS, mode: 'post' }), ['post', 'post', 'post+role+person'])
  assert.deepEqual(play(steps, { ...OPTIONS, mode: 'off' }), ['public-off', 'public-off', 'post+role+person'])
})

test('an owner who is not signed in still pings the role', () => {
  assert.deepEqual(play([[0, on(), { isOwner: true, hasKey: true }], [0, off(), { isOwner: true, hasKey: true }]]), ['post+role', 'post'])
})

test('a test mentions the owner and changes nothing: the next real routing still pings the role', () => {
  const check: Report = { ...on(), event: 'test' }
  assert.deepEqual(play([[0, check, OWNER], [0, check, OWNER], [0, on(), OWNER]]), ['post+person', 'post+person', 'post+role+person'])
  assert.deepEqual(play([[0, check, ANN]]), ['owner-only'])
})

test('what version 2.0 remembered about a person is no obstacle', () => {
  const old = { news: 'routed claude-opus-5-5 x', at: T0, day: Math.floor(T0 / DAY), posts: 1 } as unknown as Recent
  assert.equal(decide(EMPTY, old, on(), T0, ANN, OPTIONS).post, true)
})

test('the web is news of its own', () => {
  assert.deepEqual(play([[0, on(), ANN], [0, web(on()), ANN]]), ['post+person', 'post+person'])
})

test('a web session that starts anew has nothing new to say, however much later', () => {
  assert.deepEqual(
    play([[0, web(on()), ANN], [3, web(on()), ANN], [4, web(off()), ANN], [6, web(off()), ANN], [7, web(on()), ANN]]),
    ['post+person', 'repeat', 'post+person', 'repeat', 'post+person'],
  )
})

test('the owner on the web: the role is pinged, by the same 7-day rule, and the daily limit holds without the key', () => {
  const there: Sender = { ...OWNER, hasKey: false }
  assert.deepEqual(play([[0, web(on()), there], [1, on(), OWNER], [2, web(on(B, 'claude-sonnet-5-6')), there]]), [
    'post+role+person', 'post+person', 'post+role+person',
  ])
  const flips = play(Array.from({ length: 6 }, (_, i) => [i * MIN, web(i % 2 ? off() : on()), there]))
  assert.deepEqual(flips.map(r => r.startsWith('post')), [true, true, true, true, false, false])
})

test('two Claude accounts of one person are news apart, in the terminal and on the web', () => {
  const [main, alt] = [{ ...ANN, profile: 'main' }, { ...ANN, profile: 'alt' }]
  for (const there of [(r: Report) => r, web])
    assert.deepEqual(
      play([[0, there(on()), main], [0.1, there(on()), alt], [0.2, there(off()), alt], [0.3, there(on()), main], [0.4, there(off()), main], [0.5, there(off()), alt]]),
      ['post+person', 'post+person', 'post+person', 'repeat', 'post+person', 'repeat'],
    )
  // One person all the same: their daily limit is for both.
  const flips = play(Array.from({ length: 6 }, (_, i) => [i * MIN, on(String(i).repeat(16)), i % 2 ? main : alt]))
  assert.deepEqual(flips.map(r => r.startsWith('post')), [true, true, true, true, false, false])
})

test('what is remembered about a profile is its own, and goes with it', () => {
  const report = (recent: Recent | undefined, profile: string | undefined, r: Report) =>
    decide(EMPTY, recent, r, T0, { ...ANN, ...(profile !== undefined && { profile }) }, OPTIONS).recent!
  const all = report(report(report(undefined, 'main', web(on())), 'alt', web(on(B))), undefined, web(on(A, 'claude-fable-5-2')))
  assert.deepEqual(routedOnWeb(all, 'main'), { 'claude-opus-5-5': { id: A, effort: 25, standard: 40 } })
  assert.deepEqual(routedOnWeb(all, 'alt'), { 'claude-opus-5-5': { id: B, effort: 25, standard: 40 } })
  assert.deepEqual(Object.keys(routedOnWeb(all, undefined)), ['claude-fable-5-2'])
  const less = withProfiles(all, ['alt', undefined])
  assert.deepEqual([routedOnWeb(less, 'main'), Object.keys(less.models).length, less.posts], [{}, 2, all.posts])
  const heard = [{ user: '2', at: T0 }]
  assert.equal(isAnyoneRouted([['2', withProfiles(all, ['alt'])]], heard, 'claude-opus-5-5', T0), true)
  assert.equal(isAnyoneRouted([['2', withProfiles(all, [undefined])]], heard, 'claude-opus-5-5', T0), false)
})

test('what is remembered about the web says enough to carry on from', () => {
  const d = decide(EMPTY, undefined, web(on()), T0, ANN, OPTIONS)
  assert.deepEqual(routedOnWeb(d.recent, undefined), { 'claude-opus-5-5': { id: A, effort: 25, standard: 40 } })
  const e = decide(d.ledger, d.recent, web(off()), T0 + DAY, ANN, OPTIONS)
  assert.deepEqual(routedOnWeb(e.recent, undefined), {})
  assert.deepEqual(routedOnWeb(decide(EMPTY, undefined, on(), T0, ANN, OPTIONS).recent, undefined), {}) // the terminal is another matter
  assert.deepEqual(routedOnWeb(undefined, undefined), {})
})

test('memory older than the window is dropped', () => {
  const first = decide(EMPTY, undefined, on(), T0, OWNER, OPTIONS)
  const d = decide(first.ledger, undefined, on(B, 'claude-sonnet-5-6'), T0 + 9 * DAY, ANN, OPTIONS)
  assert.deepEqual([d.ledger.classes, Object.keys(d.ledger.active)], [{}, ['sonnet']])
})

test('a report is rebuilt from checked fields; anything odd is refused', () => {
  const ok = { event: 'routed', model: 'claude-opus-5-5', id: A, effort: 25, standard: 40 }
  assert.deepEqual(parseReport({ ...ok, extra: 'x', user: '1', surface: '<b>' }, false), ok)
  assert.deepEqual(parseReport({ ...ok, surface: 'web' }, false), { ...ok, surface: 'web' })
  const bad: unknown[] = [
    null, [], 'x', {}, { ...ok, event: 'other' }, { ...ok, event: 'test' }, { ...ok, model: 'claude-opus-5-5 <@&1>' },
    { ...ok, model: 'claude-scam-1-0' }, { ...ok, id: '@everyone' }, { ...ok, id: 'free-nitro-example' },
    { ...ok, id: 'a'.repeat(65) }, { ...ok, effort: '25' }, { ...ok, effort: 40 }, { ...ok, effort: -1 },
    { ...ok, effort: 2.5 }, { ...ok, standard: 1e9 },
  ]
  for (const b of bad) assert.equal(parseReport(b, false), null, JSON.stringify(b))
})

test('the owner may send a new kind of ID or class, still without markup', () => {
  const r = { event: 'routed', model: 'claude-newname-6-0', id: 'pin_New-1', effort: 25, standard: 40 }
  assert.deepEqual(parseReport(r, true), r)
  assert.equal(parseReport({ ...r, id: '`@everyone`' }, true), null)
  assert.equal(parseReport({ ...r, event: 'test' }, true)?.event, 'test')
})
