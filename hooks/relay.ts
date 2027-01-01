// The relay, and who this computer is to it: the owner, someone signed in with
// Discord, or nobody in particular.

import type { EngineInterface } from 'claude-code'

/** It holds the channel's webhook; none is in this mod. Empty: no alerts. */
export const RELAY = 'https://routing-status.voxelbench.workers.dev'
const TIMEOUT_MS = 15_000

/** Whose routings these are. The token is worth nothing but alerts about this person. */
export type Connection = { token: string; name: string }

/** Whether this is Claude Code on the web. Each session there starts on a new machine, without the stored values of others. */
export async function isWeb($: EngineInterface): Promise<boolean> {
  return (await $.env.get('CLAUDE_CODE_REMOTE')) === 'true'
}

/** The sign-in as one line for a web environment's settings, where it outlasts the sessions. */
export const keyLine = ({ token, name }: Connection) => `ROUTING_STATUS_KEY=${name}:${token}`

/** The sign-in from those settings; undefined for anything that is not one. */
function fromKey(key: string | undefined): Connection | undefined {
  const [, name, token] = /^([\w.]{2,32}):([0-9a-f]{64})$/.exec(key?.trim() ?? '') ?? []

  return name === undefined || token === undefined ? undefined : { token, name }
}

export type Link = { url: string; code: string; token: string }

export async function relayUrl($: EngineInterface): Promise<string> {
  return (await $.env.get('ROUTING_STATUS_RELAY')) ?? RELAY
}

/** The owner's own key, a file on the owner's machine; undefined for everyone else. */
export async function ownerKey($: EngineInterface): Promise<string | undefined> {
  const home = (await $.env.get('HOME')) ?? (await $.env.get('USERPROFILE')) ?? ''
  const dir = (await $.env.get('CLAUDE_CONFIG_DIR')) || `${home}/.claude`
  const key = await $.fs.read(`${dir}/routing-status/owner-key`).catch(() => '')

  return key.trim() || undefined
}

export async function connection($: EngineInterface): Promise<Connection | undefined> {
  const stored = (await $.store.get('connection')) as Connection | undefined

  if (stored !== undefined) {
    return stored
  }

  const given = fromKey(await $.env.get('ROUTING_STATUS_KEY'))

  // One that was given up stays in the settings until the person takes it out.
  return given === undefined || given.token === (await $.store.get('spentKey')) ? undefined : given
}

export async function forget($: EngineInterface): Promise<void> {
  const me = await connection($)
  await $.store.delete('connection')
  await $.store.delete('webKey')
  await $.store.delete('watch')
  await $.store.delete('profile')

  if (me !== undefined) {
    await $.store.set('spentKey', me.token)
  }
}

export type Reply = { status: number; body: Record<string, unknown> }

/** One request to the relay; null when it did not answer sensibly. */
export async function ask(
  $: EngineInterface,
  method: 'GET' | 'POST' | 'PUT' | 'DELETE',
  path: string,
  headers: Record<string, string>,
  body?: Record<string, unknown>,
  timeoutMs = TIMEOUT_MS,
): Promise<Reply | null> {
  try {
    const res = await $.http.fetch(`${await relayUrl($)}${path}`, {
      method,
      headers: { 'content-type': 'application/json', ...headers },
      ...(body !== undefined && { body: JSON.stringify(body) }),
      timeoutMs,
    })

    return { status: res.status, body: JSON.parse(res.text) as Record<string, unknown> }
  } catch {
    return null
  }
}

/** A link to sign in with; null when the relay cannot be reached. */
export async function openLink($: EngineInterface): Promise<Link | null> {
  const { status, body: { url, code, token } = {} } = (await ask($, 'POST', '/v1/connect', {})) ?? {}

  return status === 200 && typeof url === 'string' && typeof code === 'string' && typeof token === 'string'
    ? { url, code, token }
    : null
}

/** How the signing in stands; once done, it is remembered here. */
export async function checkLink($: EngineInterface, token: string): Promise<'pending' | 'expired' | Connection> {
  const { status, body: { state, name } = {} } = (await ask($, 'GET', '/v1/connect', { 'x-connection': token })) ?? {}

  if (status !== 200 || state === 'pending') {
    return 'pending' // no answer is no verdict: asked again
  }

  if (state !== 'connected' || typeof name !== 'string') {
    return 'expired'
  }

  const old = await connection($)
  const now = { token, name }
  await $.store.set('connection', now)
  // Whether another computer does the checks is for the relay to say again, at the next check.
  await $.store.delete('watch')
  await $.store.delete('profile')
  await $.store.delete('checkedIn')

  if (old !== undefined && old.token !== token) {
    await ask($, 'DELETE', '/v1/connect', { 'x-connection': old.token })
  }

  return now
}

/** In how many other places the person is signed in; null when the relay does not say. */
export async function otherPlaces($: EngineInterface, { token }: Connection): Promise<number | null> {
  const reply = await ask($, 'GET', '/v1/connect', { 'x-connection': token })

  return reply?.status === 200 && typeof reply.body.others === 'number' ? reply.body.others : null
}

/**
 * The person's key for the web. On the web it is the sign-in itself; elsewhere it is
 * one of its own, so that it outlives this computer's. Null when there is none to be had.
 */
export async function webKey($: EngineInterface): Promise<Connection | null> {
  const me = await connection($)

  if (me === undefined || (await isWeb($))) {
    return me ?? null
  }

  const kept = await $.store.get('webKey')

  if (typeof kept === 'string' && (await ask($, 'PUT', '/v1/connect', { 'x-connection': kept }))?.status === 200) {
    return { token: kept, name: me.name }
  }

  const reply = await ask($, 'POST', '/v1/connect/web', { 'x-connection': me.token })
  const token = reply?.status === 200 ? reply.body.token : undefined

  if (typeof token !== 'string') {
    return null
  }

  await $.store.set('webKey', token)

  return { token, name: me.name }
}

/** Undoes the signing in on both sides, here or in every place; false when the relay could not be told. */
export async function disconnect(
  $: EngineInterface,
  { token }: Connection,
  { isAll = false, timeoutMs }: { isAll?: boolean; timeoutMs?: number } = {},
): Promise<boolean> {
  const path = `/v1/connect${isAll ? '?all=1' : ''}`
  const reply = await ask($, 'DELETE', path, { 'x-connection': token }, undefined, timeoutMs)

  if (reply?.status !== 200) {
    return false
  }

  await forget($)

  return true
}

const LOST = 'Your Discord is no longer connected, so no alerts are posted. Run /routing setup to connect it again.'

/** The relay does not know the sign-in any more: forgotten here too, and said. */
export async function loseConnection($: EngineInterface): Promise<void> {
  await forget($)
  $.ui.log(LOST)
}

const HOUR_MS = 3_600_000

/**
 * One of a person's computers does the background checks for all: this one, another, or
 * another that is silent; or each does its own. Undefined where the relay has not said.
 */
const ROLES = ['here', 'elsewhere', 'away', 'all'] as const
export type Watch = (typeof ROLES)[number]

export async function watchOf($: EngineInterface): Promise<Watch | undefined> {
  return (await $.store.get('watch')) as Watch | undefined
}

/** What a person calls the Claude account that is used here, when they have more than one. */
export async function profileOf($: EngineInterface): Promise<string | undefined> {
  return (await $.store.get('profile')) as string | undefined
}

/** Keeps what the relay said about this place when it checked in. */
async function keepAnswer($: EngineInterface, { watch, profile }: Record<string, unknown>): Promise<void> {
  if (typeof profile === 'string') {
    await $.store.set('profile', profile)
  } else {
    await $.store.delete('profile')
  }

  const role = ROLES.find(one => one === watch)

  if (role === undefined) {
    await $.store.delete('watch')
  } else {
    await $.store.set('watch', role)
  }
}

/** Lets this computer alone do the checks, or every one its own; false when the relay could not be told. */
export async function chooseWatch(
  $: EngineInterface,
  { token }: Connection,
  choice: 'here' | 'all',
): Promise<boolean> {
  const reply = await ask($, 'PUT', `/v1/connect?watch=${choice}`, { 'x-connection': token })

  if (reply?.status !== 200) {
    return false
  }

  await keepAnswer($, reply.body)

  return true
}

/** What this place says about itself: a web session looks after itself, and has no part in who does the checks. */
async function placeOf($: EngineInterface): Promise<string> {
  return (await isWeb($)) ? 'place=web' : 'watch=auto'
}

/** What a profile may be called: it is shown in the alerts. */
export const PROFILE = /^[a-z0-9_-]{1,6}$/

/**
 * Names the Claude account used here, '' for no name; false when the relay could not be
 * told. The web key made here is for the same account, and gets the same name.
 */
export async function chooseProfile($: EngineInterface, { token }: Connection, name: string): Promise<boolean> {
  const path = `/v1/connect?${await placeOf($)}&profile=${name}`
  const reply = await ask($, 'PUT', path, { 'x-connection': token })

  if (reply?.status !== 200 || (reply.body.profile ?? '') !== name) {
    return false
  }

  await keepAnswer($, reply.body)
  const key = await $.store.get('webKey')

  if (typeof key === 'string') {
    await ask($, 'PUT', `/v1/connect?profile=${name}`, { 'x-connection': key })
  }

  return true
}

/**
 * Says once an hour that this computer is in use, and hears whether it is the one that
 * does the checks. The relay deletes a sign-in it has not heard of for 30 days: that is
 * how it forgets people whose mod is simply gone.
 */
export async function checkIn($: EngineInterface): Promise<void> {
  const me = await connection($)
  const now = await $.clock.now()
  const last = await $.store.get('checkedIn', { isVersioned: true })

  if (me === undefined || (typeof last.value === 'number' && now - last.value < HOUR_MS)) {
    return
  }

  // Claimed first, so that of several sessions one does it.
  if (!(await $.store.set('checkedIn', now, { ifVersion: last.version })).isSet) {
    return
  }

  const reply = await ask($, 'PUT', `/v1/connect?${await placeOf($)}`, { 'x-connection': me.token })

  if (reply?.status === 401) {
    await loseConnection($)
  } else if (reply?.status === 200) {
    await keepAnswer($, reply.body)
  }
}

/** A mod that is removed has little time left. */
const GOODBYE_MS = 3_000

/** The mod is being removed or turned off: the relay no longer needs to know who this is. */
export async function sayGoodbye($: EngineInterface): Promise<void> {
  const me = await connection($)

  if (me !== undefined) {
    await disconnect($, me, { timeoutMs: GOODBYE_MS })
  }
}

type Routing = { id: string; effort: number; standard: number }

/**
 * Where the person's web sessions stood, as the relay knows it, for a new one to carry
 * on from; null when it cannot say.
 */
export async function routedBefore($: EngineInterface): Promise<Record<string, Routing> | null> {
  const me = await connection($)

  if (me === undefined) {
    return null
  }

  const reply = await ask($, 'GET', '/v1/state', { 'x-connection': me.token })
  const routed = reply?.status === 200 ? reply.body.routed : undefined

  return typeof routed === 'object' && routed !== null ? (routed as Record<string, Routing>) : null
}
