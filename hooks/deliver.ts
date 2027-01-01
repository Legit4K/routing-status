// Getting alerts to the channel, through the relay, for people who are signed in. What
// fails stays queued and is tried again a minute later.

import type { EngineInterface } from 'claude-code'

import type { Alert } from './alert'
import { ask, connection, isWeb, loseConnection, ownerKey, relayUrl } from './relay'
import type { Queued, Tells } from './rules'

const DAY_MS = 86_400_000

async function isKnown($: EngineInterface): Promise<boolean> {
  return (await ownerKey($)) !== undefined || (await connection($)) !== undefined
}

/** What is worth telling. A routing waits for someone to sign in; its end is only for who is. */
export async function tells($: EngineInterface): Promise<Tells> {
  const hasRelay = (await relayUrl($)) !== ''

  return { routed: hasRelay, standard: hasRelay && (await isKnown($)) }
}

export async function report(
  $: EngineInterface,
  { event, model, id, effort, standard, surface }: Omit<Alert, 'event'> & { event: Alert['event'] | 'test' },
): Promise<{ isDone: boolean; note: string }> {
  const key = await ownerKey($)
  const me = await connection($)
  const headers = {
    ...(key !== undefined && { authorization: `Bearer ${key}` }),
    ...(me !== undefined && { 'x-connection': me.token }),
  }
  const reply = await ask($, 'POST', '/v1/report', headers, {
    event,
    model,
    id,
    effort,
    standard,
    ...((surface === 'web' || (await isWeb($))) && { surface: 'web' }),
  })

  if (reply === null) {
    return { isDone: false, note: 'relay not reached' }
  }

  const { status, body } = reply

  if (status === 200) {
    return { isDone: true, note: body.posted === true ? 'posted' : `skipped (${String(body.reason)})` }
  }

  if (status === 401 && body.error === 'not connected') {
    // Signed out on the relay's side: said here, and kept for when they are back.
    await loseConnection($)

    return { isDone: false, note: 'Discord no longer connected' }
  }

  // Another 401 is a wrong owner key, which can be put right. The other refusals are final.
  return status === 401 || status === 429 || status >= 500
    ? { isDone: false, note: status === 401 ? 'owner key refused' : `relay answered ${status}` }
    : { isDone: true, note: `refused (${status})` }
}

/** Whether anything in the queue could go out now. */
export async function hasMail($: EngineInterface, queue: readonly Queued[]): Promise<boolean> {
  return queue.length > 0 && (await isKnown($))
}

/** Sends what is queued, oldest first; returns what is left for the next try. */
export async function deliver($: EngineInterface, queue: readonly Queued[], now: number): Promise<readonly Queued[]> {
  if (!(await hasMail($, queue))) {
    return queue
  }

  const left: Queued[] = []

  for (const alert of queue) {
    const { isDone, note } = await report($, alert)
    await $.store.set('central', { at: now, note })

    if (!isDone && now - alert.at < DAY_MS) {
      left.push(alert)
    }
  }

  return left
}
