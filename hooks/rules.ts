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
  queue: Queued[]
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
  const tell = (event: Alert['event'], facts: NonNullable<Track['routing']>): Queued[] =>
    tells[event] ? [...track.queue, { event, model, ...facts, at: now }] : track.queue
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
