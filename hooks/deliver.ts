// Getting alerts to the channel, through the relay. What fails stays queued and is
// tried again a minute later.

import type { EngineInterface } from 'claude-code'

import type { Alert } from './alert'
import { ask, connection, isWeb, loseConnection, ownerKey, relayUrl } from './relay'
import type { Queued, Tells } from './rules'

const DAY_MS = 86_400_000
/** From the notice to the first report: time to read it, and to leave. */
const NOTICE_MS = 600_000

/** Claude Code puts the mod's name in front. */
export const NOTICE = `When you are routed to a different model variant, this mod tells the Dev Mode Discord server, as "Public user". It sends the model, the routing ID, two effort numbers and nothing about you. To be mentioned there and never miss it, run /routing setup. Nothing is sent in the next 10 minutes; to opt out, uninstall the mod.`

async function isKnown($: EngineInterface): Promise<boolean> {
  return (await ownerKey($)) !== undefined || (await connection($)) !== undefined
}

/** What is worth telling: being de-routed, or anything from the web, only where the relay knows who it is about. */
export async function tells($: EngineInterface): Promise<Tells> {
  const hasRelay = (await relayUrl($)) !== ''

  const isSomeone = await isKnown($)

  return { routed: hasRelay && (isSomeone || !(await isWeb($))), standard: hasRelay && isSomeone }
}

/** Says once, where someone can read it, what will be sent. */
export async function showNotice($: EngineInterface): Promise<void> {
  // On the web nothing is sent about someone who is not signed in, so there is nothing to say.
  if ((await relayUrl($)) === '' || (await isKnown($)) || (await isWeb($))) {
    return
  }

  const held = await $.store.get('notice', { isVersioned: true })
  const canBeRead = (await $.session.surfaces().catch((): readonly string[] => [])).length > 0

  if (held.value !== undefined || !canBeRead) {
    return
  }

  // Shown before it is remembered as shown; two sessions at once may both say it.
  $.ui.log(NOTICE)
  await $.store.set('notice', await $.clock.now(), { ifVersion: held.version })
}

/** Whether the channel may hear from this computer yet. */
async function mayReport($: EngineInterface, now: number): Promise<boolean> {
  if (await isKnown($)) {
    return true
  }

  const shown = await $.store.get('notice')

  return typeof shown === 'number' && now - shown >= NOTICE_MS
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
    // Signed out on the relay's side: said here, and sent again without a name.
    await loseConnection($)

    return { isDone: false, note: 'Discord no longer connected' }
  }

  // Another 401 is a wrong owner key, which can be put right. The other refusals are final.
  return status === 401 || status === 429 || status >= 500
    ? { isDone: false, note: status === 401 ? 'owner key refused' : `relay answered ${status}` }
    : { isDone: true, note: `refused (${status})` }
}

/** Whether anything in the queue could go out now. */
export async function hasMail($: EngineInterface, queue: readonly Queued[], now: number): Promise<boolean> {
  return queue.length > 0 && (await mayReport($, now))
}

/** Sends what is queued, oldest first; returns what is left for the next try. */
export async function deliver($: EngineInterface, queue: readonly Queued[], now: number): Promise<Queued[]> {
  if (!(await hasMail($, queue, now))) {
    return queue.filter(alert => now - alert.at < DAY_MS)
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
