// One model's routing, followed across every open session: the record is shared, and
// the session that takes the lease does the testing and sending for all.

import type { EngineInterface } from 'claude-code'

import { routingId } from './alert'
import { deliver, hasMail, showNotice, tells } from './deliver'
import { testEffort } from './effort'
import { isWeb, routedBefore } from './relay'
import { NEW, settle, step } from './rules'
import type { Track } from './rules'

/** Longer than a test and a round of sending can take. */
export const LEASE_MS = 240_000

const busy = new Set<string>()
const keyOf = (model: string) => `model:${model}`

export async function trackOf($: EngineInterface, model: string): Promise<Track> {
  return ((await $.store.get(keyOf(model))) as Track | undefined) ?? NEW
}

/**
 * A new web session knows nothing of the ones before. It takes over what they last
 * reported, so that it speaks up about changes alone.
 */
export async function recall($: EngineInterface): Promise<void> {
  if (!(await isWeb($)) || (await $.store.get('recalled')) !== undefined) {
    return
  }

  const routed = await routedBefore($)

  if (routed === null) {
    return
  }

  for (const [model, routing] of Object.entries(routed)) {
    await $.store.set(keyOf(model), { state: 'routed', routing, queue: [] } satisfies Track, { ifVersion: 0 })
  }

  await $.store.set('recalled', await $.clock.now())
}

/** Takes in one live check: `token` is the routing token the server gave, '' for none. */
export async function track($: EngineInterface, model: string, token: string): Promise<void> {
  if (busy.has(model)) {
    return
  }

  busy.add(model)

  try {
    await follow($, model, token)
  } finally {
    busy.delete(model)
  }
}

async function follow($: EngineInterface, model: string, token: string): Promise<void> {
  await showNotice($)

  const key = keyOf(model)
  const held = await $.store.get(key, { isVersioned: true })
  const { leaseUntil = 0, ...track } = (held.value as Track | undefined) ?? NEW
  const now = await $.clock.now()
  const id = token === '' ? null : routingId(token)
  const todo = step(track, id, now)

  if (leaseUntil > now || (todo === 'nothing' && !(await hasMail($, track.queue, now)))) {
    return
  }

  const claim = await $.store.set(key, { ...track, leaseUntil: now + LEASE_MS }, { ifVersion: held.version })

  if (!claim.isSet) {
    return
  }

  const verdict = todo === 'test' ? await testEffort($, model, token) : null
  const next = todo === 'nothing' ? track : settle(track, model, id, verdict, await $.clock.now(), await tells($))

  // Kept before anything is sent: a session that ends here loses no alert.
  const kept = await $.store.set(key, { ...next, leaseUntil: now + LEASE_MS }, { ifVersion: claim.version })

  if (!kept.isSet) {
    return
  }

  const queue = await deliver($, next.queue, await $.clock.now())
  await $.store.set(key, { ...next, queue }, { ifVersion: kept.version })
}
