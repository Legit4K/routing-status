// Signing in with Discord: who a person is, and nothing more. Discord's own token is
// given back as soon as it has answered that.

export type DiscordEnv = {
  DISCORD_CLIENT_ID: string
  DISCORD_CLIENT_SECRET: string
  /** Another address for tests. */
  DISCORD_API?: string
}

const TIMEOUT_MS = 10_000
const callback = (origin: string) => `${origin}/connect/callback`

export function authorizeUrl(env: DiscordEnv, origin: string, state: string): string {
  const query = new URLSearchParams({
    client_id: env.DISCORD_CLIENT_ID,
    response_type: 'code',
    redirect_uri: callback(origin),
    scope: 'identify',
    state,
  })

  return `https://discord.com/oauth2/authorize?${query}`
}

/** `name` is the unique one; `shown` is the one they chose to be seen by. */
export type Person = { id: string; name: string; shown: string }

/** A name as it can stand in an alert: one line, with nothing invisible that could turn it around. */
const plain = (name: unknown) =>
  typeof name === 'string' ? [...name.replace(/\p{C}/gu, '').replace(/\s+/g, ' ').trim()].slice(0, 32).join('') : ''

/** The person behind a code from Discord, or null when Discord does not vouch for it. */
export async function whoIs(env: DiscordEnv, origin: string, code: string): Promise<Person | null> {
  const api = env.DISCORD_API ?? 'https://discord.com/api/v10'
  const app = {
    'content-type': 'application/x-www-form-urlencoded',
    authorization: `Basic ${btoa(`${env.DISCORD_CLIENT_ID}:${env.DISCORD_CLIENT_SECRET}`)}`,
  }
  const signal = AbortSignal.timeout(TIMEOUT_MS)

  try {
    const granted = await fetch(`${api}/oauth2/token`, {
      method: 'POST',
      headers: app,
      body: new URLSearchParams({ grant_type: 'authorization_code', code, redirect_uri: callback(origin) }),
      signal,
    })

    if (!granted.ok) {
      console.error(`discord refused a sign-in: ${granted.status}`)

      return null
    }

    const { access_token: token } = (await granted.json()) as { access_token: string }
    const asked = await fetch(`${api}/users/@me`, { headers: { authorization: `Bearer ${token}` }, signal })
    const { id, username, global_name }: Record<string, unknown> = asked.ok ? await asked.json() : {}
    await fetch(`${api}/oauth2/token/revoke`, {
      method: 'POST',
      headers: app,
      body: new URLSearchParams({ token, token_type_hint: 'access_token' }),
      signal,
    }).catch(() => undefined)

    return typeof id === 'string' && /^\d{15,22}$/.test(id) && typeof username === 'string'
      ? { id, name: username, shown: plain(global_name) || username }
      : null
  } catch {
    console.error('discord could not be reached for a sign-in')

    return null
  }
}
