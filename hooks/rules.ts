// When something is an alert. Pure: what is remembered about one model, and how a
// check changes it.

import type { Alert } from './alert'
import type { Verdict } from './effort'

const MINUTE = 60_000
const RETEST_MS = 360 * MINUTE
const RETRY_UNCLEAR_MS = 30 * MINUTE
/** Two checks in a row, a minute apart, less some slack for a slow one. */
const GONE_MS = 50_000

export type Queued = Alert & { at: number }

export type Track = {
  state: 'routed' | 'standard'
  /** The routing this state came from. */
  routing?: { id: string; effort: number; standard: number }
  tested?: Verdict & { id: string; at: number }
  missingSince?: number
  /** Until then one session is testing or sending; the others leave the record alone. */
  leaseUntil?: number
  /** Alerts not delivered yet. */
  queue: readonly Queued[]
}

/** Which events are worth an alert. */
export type Tells = Record<Alert['event'], boolean>

export const NEW: Track = { state: 'standard', queue: [] }

/** What a check that found `id` (null: none) calls for. */
export function step(track: Track, id: string | null, now: number): 'nothing' | 'test' | 'miss' | 'gone' | 'back' {
  if (id === null) {
    if (track.state === 'standard') {
      return 'nothing'
    }

    return track.missingSince === undefined
      ? 'miss'
      : now - track.missingSince >= GONE_MS ? 'gone' : 'nothing'
  }

  const { tested } = track
  const holds = tested?.verdict === 'unclear' ? RETRY_UNCLEAR_MS : RETEST_MS
  const isSettled =
    tested?.id === id &&
    now - tested.at < holds &&
    // Back after it was gone: a new routing, whatever was measured before.
    !(tested.verdict === 'routed' && track.state === 'standard')

  return !isSettled ? 'test' : track.missingSince === undefined ? 'nothing' : 'back'
}

/** The record after that check; `verdict` is the effort test's, when one was run. */
export function settle(
  track: Track,
  model: string,
  id: string | null,
  verdict: Verdict | null,
  now: number,
  tells: Tells,
): Track {
  const { missingSince, ...rest } = track
  const old = track.routing
  // While nobody is signed in, a routing waits for that, but only for as long as it lasts.
  const before = tells.standard ? track.queue : []
  const tell = (event: Alert['event'], facts: NonNullable<Track['routing']>): readonly Queued[] =>
    tells[event] ? [...before, { event, model, ...facts, at: now }] : before
  const toStandard = (from: Omit<Track, 'missingSince'>): Track =>
    track.state === 'routed' && old !== undefined
      ? { ...from, state: 'standard', queue: tell('standard', old) }
      : { ...from, state: 'standard' }

  if (id === null) {
    if (track.state === 'standard') {
      return rest
    }

    return missingSince === undefined || now - missingSince < GONE_MS
      ? { ...rest, missingSince: missingSince ?? now }
      : toStandard(rest)
  }

  if (verdict === null) {
    return rest
  }

  const next = { ...rest, tested: { ...verdict, id, at: now } }

  if (verdict.verdict === 'unclear') {
    return next
  }

  if (verdict.verdict === 'same') {
    return toStandard(next)
  }

  const routing = { id, effort: verdict.effort, standard: verdict.standard }
  const isNew = track.state === 'standard' || old?.id !== id

  return { ...next, state: 'routed', routing, queue: isNew ? tell('routed', routing) : track.queue }
}

/** What a terminal knows about one model on the web. */
export type Seen = {
  /** The routing ID the web has for it. */
  id: string
  /** What the effort test found from here; `known`: the relay has it from a web session. */
  verdict: Verdict['verdict'] | 'known'
  at: number
  missingSince?: number
}

export type Far = { seen?: Seen; leaseUntil?: number; queue: readonly Queued[] }

/**
 * What the web's ID (null: none), seen from the terminal, calls for. It is tested once:
 * from here the standard number proves nothing, so asking again would not help.
 */
export function look(seen: Seen | undefined, id: string | null, now: number): 'nothing' | 'test' | 'miss' | 'gone' | 'back' {
  if (id === null) {
    return seen === undefined
      ? 'nothing'
      : seen.missingSince === undefined
        ? 'miss'
        : now - seen.missingSince >= GONE_MS ? 'gone' : 'nothing'
  }

  if (seen?.id !== id || (seen.verdict === 'unclear' && now - seen.at >= RETRY_UNCLEAR_MS)) {
    return 'test'
  }

  return seen.missingSince === undefined ? 'nothing' : 'back'
}

/** The record once an ID was tested from here. Only another number is news. */
export function learn(far: Far, model: string, id: string, verdict: Verdict | 'known', now: number): Far {
  const seen: Seen = { id, verdict: verdict === 'known' ? verdict : verdict.verdict, at: now }

  return verdict !== 'known' && verdict.verdict === 'routed'
    ? {
        seen,
        queue: [
          ...far.queue,
          { event: 'routed', surface: 'web', model, id, effort: verdict.effort, standard: verdict.standard, at: now },
        ],
      }
    : { seen, queue: far.queue }
}
