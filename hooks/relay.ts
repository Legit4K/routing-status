// The relay, and who this computer is to it: the owner, someone signed in with
// Discord, or nobody in particular.

import type { EngineInterface } from 'claude-code'

/** It holds the channel's webhook; none is in this mod. Empty: no alerts. */
export const RELAY = 'https://routing-status.voxelbench.workers.dev'
const TIMEOUT_MS = 15_000

/** Whose routings these are. The token is worth nothing but alerts about this person. */
export type Connection = { token: string; name: string }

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
  return (await $.store.get('connection')) as Connection | undefined
}

export async function forget($: EngineInterface): Promise<void> {
  await $.store.delete('connection')
}

export type Reply = { status: number; body: Record<string, unknown> }

/** One request to the relay; null when it did not answer sensibly. */
export async function ask(
  $: EngineInterface,
  method: 'GET' | 'POST' | 'DELETE',
  path: string,
  headers: Record<string, string>,
  body?: Record<string, unknown>,
): Promise<Reply | null> {
  try {
    const res = await $.http.fetch(`${await relayUrl($)}${path}`, {
      method,
      headers: { 'content-type': 'application/json', ...headers },
      ...(body !== undefined && { body: JSON.stringify(body) }),
      timeoutMs: TIMEOUT_MS,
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

  if (old !== undefined && old.token !== token) {
    await ask($, 'DELETE', '/v1/connect', { 'x-connection': old.token })
  }

  return now
}

/** Undoes the signing in on both sides; false when the relay could not be told. */
export async function disconnect($: EngineInterface, { token }: Connection): Promise<boolean> {
  const reply = await ask($, 'DELETE', '/v1/connect', { 'x-connection': token })

  if (reply?.status !== 200) {
    return false
  }

  await forget($)

  return true
}
