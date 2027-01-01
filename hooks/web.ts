// Claude Code on the web, watched from the terminal, which is open far more often. Its
// routing IDs can be seen from here, and one that is gone is gone. Whether an ID is a
// real routing is only certain in a web session: the effort test may count from here
// when the number differs, never when it does not.

import type { EngineInterface } from 'claude-code'

import { parseModel, routingId } from './alert'
import { deliver } from './deliver'
import { testEffort } from './effort'
import { routedBefore } from './relay'
import { learn, look } from './rules'
import type { Far } from './rules'
import { LEASE_MS } from './track'

const keyOf = (model: string) => `web:${model}`

export async function farOf($: EngineInterface, model: string): Promise<Far> {
  return ((await $.store.get(keyOf(model))) as Far | undefined) ?? { queue: [] }
}

/** Takes in one look at the web: `token` is the routing token it has for the model, '' for none. */
export async function trackWeb($: EngineInterface, model: string, token: string): Promise<void> {
  const key = keyOf(model)
  const held = await $.store.get(key, { isVersioned: true })
  const { leaseUntil = 0, ...far } = (held.value as Far | undefined) ?? { queue: [] }
  const now = await $.clock.now()
  const id = token === '' ? null : routingId(token)
  const todo = look(far.seen, id, now)

  if (leaseUntil > now || (todo === 'nothing' && far.queue.length === 0)) {
    return
  }

  const claim = await $.store.set(key, { ...far, leaseUntil: now + LEASE_MS }, { ifVersion: held.version })

  if (!claim.isSet) {
    return
  }

  // What is still to be sent goes first: the relay's memory, asked below, depends on it.
  const next = far.queue.length > 0 ? far : await settleWeb($, model, token, far, todo, now)
  // Kept before anything is sent: a session that ends here loses no alert.
  const kept = await $.store.set(key, { ...next, leaseUntil: now + LEASE_MS }, { ifVersion: claim.version })

  if (!kept.isSet) {
    return
  }

  const queue = await deliver($, next.queue, await $.clock.now())
  await $.store.set(key, { ...next, queue }, { ifVersion: kept.version })
}

async function settleWeb(
  $: EngineInterface,
  model: string,
  token: string,
  far: Far,
  todo: ReturnType<typeof look>,
  now: number,
): Promise<Far> {
  const { seen, queue } = far

  if (seen !== undefined && (todo === 'miss' || todo === 'back')) {
    const { missingSince: _, ...rest } = seen

    return { queue, seen: todo === 'miss' ? { ...rest, missingSince: now } : rest }
  }

  // Web sessions may have found out more since: the relay remembers what they reported.
  const routed = await routedBefore($)

  if (routed === null) {
    return far // not reached: again with the next look
  }

  const was = routed[model]

  if (todo === 'gone') {
    return was !== undefined && was.id === seen?.id
      ? { queue: [...queue, { event: 'standard', surface: 'web', model, ...was, at: now }] }
      : { queue }
  }

  const id = routingId(token)
  const next = learn(far, model, id, was?.id === id ? 'known' : await testEffort($, model, token), await $.clock.now())

  if (seen?.id !== id && (next.seen?.verdict === 'same' || next.seen?.verdict === 'unclear')) {
    const name = parseModel(model)?.name ?? model
    $.ui.log(`Claude Code Web has a new routing ID for ${name}. Open a web session to see whether it is real.`)
  }

  return next
}
