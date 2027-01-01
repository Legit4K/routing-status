// Drawn by `npm run images`, and part of the Worker, so that no request has to load them.
import letters from '../public/base/letters.bin'
import sheet from '../public/base/sheet.json'
import { Channel } from './channel.ts'
import type { ChannelEnv } from './channel.ts'
import { authorizeUrl, whoIs } from './discord.ts'
import type { DiscordEnv } from './discord.ts'
import { parseReport } from './ledger.ts'
import { askPage, declinedPage, donePage, expiredPage, failedPage } from './page.ts'
import { stamp } from './stamp.ts'
import type { Sheet, Wanted } from './stamp.ts'

export { Channel }

type Limit = { limit: (options: { key: string }) => Promise<{ success: boolean }> }

type Env = ChannelEnv &
  DiscordEnv & {
    CHANNEL: DurableObjectNamespace<Channel>
    ASSETS: { fetch: (url: URL) => Promise<Response> }
    LIMIT: Limit
    OFTEN: Limit
    OWNER_KEY: string
  }

const MAX_BODY = 2048
const pixels = new Uint8Array(letters)

const answer = (status: number, body: Record<string, unknown>) => Response.json(body, { status })
const tooMany = () => answer(429, { error: 'too many requests' })

/** The picture an address names; the ones from before 1.5 have no time. */
function pictureAt(pathname: string): Wanted | null {
  const isWeb = pathname.startsWith('/web/')
  const path = isWeb ? pathname.slice('/web'.length) : pathname
  const [, routed, id = '', at] = /^\/routed\/([a-z]+-\d(?:-\d)?)\/([0-9a-f]{8})(?:\/(\d{8}))?\.png$/.exec(path) ?? []
  const [, standard, then] = /^\/standard\/([a-z]+-\d(?:-\d)?)(?:\/(\d{8}))?\.png$/.exec(path) ?? []
  const model = routed ?? standard
  const minute = at ?? then

  return model === undefined
    ? null
    : {
        event: routed === undefined ? 'standard' : 'routed',
        model,
        id,
        isWeb,
        ...(minute !== undefined && { minute: Number(minute) }),
      }
}

const hex = (data: Uint8Array) => [...data].map(n => n.toString(16).padStart(2, '0')).join('')

async function digest(text: string): Promise<string> {
  return hex(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))))
}

/** Whether the bearer is the owner's key; digests are compared, so timing says nothing about it. */
async function isOwnerKey(header: string, key: string | undefined): Promise<boolean> {
  return key !== undefined && key !== '' && (await digest(header)) === (await digest(`Bearer ${key}`))
}

async function isWithin(limit: Limit, request: Request): Promise<boolean> {
  return (await limit.limit({ key: request.headers.get('cf-connecting-ip') ?? 'unknown' })).success
}

const channelOf = (env: Env) => env.CHANNEL.getByName('central')

/** The token of the computer that asks, as the relay knows it. */
async function connectionOf(request: Request): Promise<string | null> {
  const token = request.headers.get('x-connection')

  return token === null ? null : digest(token)
}

async function report(request: Request, env: Env, origin: string): Promise<Response> {
  if (request.method !== 'POST') {
    return answer(405, { error: 'POST only' })
  }

  const authorization = request.headers.get('authorization')
  const isOwner = authorization !== null && (await isOwnerKey(authorization, env.OWNER_KEY))

  if (!isOwner && !(await isWithin(env.LIMIT, request))) {
    return tooMany()
  }

  // A key that is wrong is a setup mistake, never a public report.
  if (!isOwner && authorization !== null) {
    return answer(401, { error: 'wrong key' })
  }

  const text = await request.text()

  if (text.length > MAX_BODY) {
    return answer(413, { error: 'too large' })
  }

  let body: unknown
  try {
    body = JSON.parse(text)
  } catch {
    return answer(400, { error: 'not JSON' })
  }

  const parsed = parseReport(body, isOwner)

  if (parsed === null) {
    return answer(400, { error: 'not a report' })
  }

  const channel = channelOf(env)
  const connection = await connectionOf(request)
  const someone = connection === null ? null : await channel.whoHas(connection)

  // Never quietly turned into a report about nobody: the mod has to know.
  if (connection !== null && someone === null) {
    return answer(401, { error: 'not connected' })
  }

  const { isDelivered, posted, reason } = await channel.report(parsed, isOwner, someone, origin)

  return isDelivered ? answer(200, { posted, reason }) : answer(503, { error: 'try again later' })
}

/** The mod's side of signing in: start, ask how it went, say that it is still in use, undo. */
async function connect(request: Request, env: Env, url: URL): Promise<Response> {
  const channel = channelOf(env)
  const { origin } = url

  if (request.method === 'POST') {
    if (!(await isWithin(env.LIMIT, request))) {
      return tooMany()
    }

    const token = hex(crypto.getRandomValues(new Uint8Array(32)))
    const { id, code } = await channel.openLink(await digest(token))

    return answer(200, { url: `${origin}/connect/${id}`, code, token })
  }

  if (!(await isWithin(env.OFTEN, request))) {
    return tooMany()
  }

  const connection = await connectionOf(request)

  if (connection === null) {
    return answer(400, { error: 'no connection' })
  }

  if (request.method === 'DELETE') {
    await channel.disconnect(connection, url.searchParams.has('all'))

    return answer(200, {})
  }

  if (request.method === 'PUT') {
    const profile = url.searchParams.get('profile')

    // It is shown in the channel, so it is short and plain.
    if (profile !== null && !/^[a-z0-9_-]{0,6}$/.test(profile)) {
      return answer(400, { error: 'not a profile name' })
    }

    const isWeb = url.searchParams.get('place') === 'web'
    const place = await channel.checkIn(connection, url.searchParams.get('watch'), profile, isWeb)

    return place === null ? answer(401, { error: 'not connected' }) : answer(200, { ...place })
  }

  return request.method === 'GET' ? answer(200, { ...(await channel.stateOf(connection)) }) : answer(405, { error: 'not that' })
}

/** A key for the web, for someone who is signed in already. */
async function webKey(request: Request, env: Env): Promise<Response> {
  if (request.method !== 'POST') {
    return answer(405, { error: 'POST only' })
  }

  if (!(await isWithin(env.LIMIT, request))) {
    return tooMany()
  }

  const connection = await connectionOf(request)

  if (connection === null) {
    return answer(400, { error: 'no connection' })
  }

  const token = hex(crypto.getRandomValues(new Uint8Array(32)))

  return (await channelOf(env).addWebKey(connection, await digest(token)))
    ? answer(200, { token })
    : answer(401, { error: 'not connected' })
}

/** Where a person's web sessions stood, for a new one to carry on from. */
async function state(request: Request, env: Env): Promise<Response> {
  if (request.method !== 'GET') {
    return answer(405, { error: 'GET only' })
  }

  if (!(await isWithin(env.OFTEN, request))) {
    return tooMany()
  }

  const connection = await connectionOf(request)
  const someone = connection === null ? null : await channelOf(env).whoHas(connection)

  if (connection === null) {
    return answer(400, { error: 'no connection' })
  }

  return someone === null
    ? answer(401, { error: 'not connected' })
    : answer(200, { routed: { ...(await channelOf(env).memoryOf(someone)) } })
}

/** How many people are signed in, for the owner alone. */
async function stats(request: Request, env: Env): Promise<Response> {
  if (request.method !== 'GET') {
    return answer(405, { error: 'GET only' })
  }

  if (!(await isWithin(env.OFTEN, request))) {
    return tooMany()
  }

  return (await isOwnerKey(request.headers.get('authorization') ?? '', env.OWNER_KEY))
    ? answer(200, { ...(await channelOf(env).stats()) })
    : answer(401, { error: 'wrong key' })
}

/** The person's side: a page with the code, then Discord, then back here. */
async function signIn(request: Request, env: Env, url: URL): Promise<Response> {
  if (request.method !== 'GET') {
    return answer(405, { error: 'GET only' })
  }

  if (!(await isWithin(env.OFTEN, request))) {
    return tooMany()
  }

  const channel = channelOf(env)
  const [, id] = /^\/connect\/([a-z2-7]{10})$/.exec(url.pathname) ?? []

  if (id !== undefined) {
    const code = await channel.codeOf(id)
    const cookie = `connect=${id}; Path=/connect; Max-Age=600; HttpOnly; Secure; SameSite=Lax`

    return code === null ? expiredPage() : askPage(code, authorizeUrl(env, url.origin, id), cookie)
  }

  if (url.pathname !== '/connect/callback') {
    return answer(404, { error: 'not found' })
  }

  const state = url.searchParams.get('state') ?? ''
  const code = url.searchParams.get('code')
  const cookie = /(?:^|;\s*)connect=([a-z2-7]{10})(?:;|$)/.exec(request.headers.get('cookie') ?? '')?.[1]

  if (url.searchParams.has('error')) {
    return declinedPage()
  }

  // Only a browser that was shown the code may finish: nobody can be sent straight to
  // Discord's page and end up connected to somebody else's computer.
  if (code === null || cookie === undefined || cookie !== state || (await channel.codeOf(state)) === null) {
    return expiredPage()
  }

  const user = await whoIs(env, url.origin, code)

  if (user === null) {
    return failedPage()
  }

  return (await channel.closeLink(state, user)) ? donePage(user.name) : expiredPage()
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url)
    const { origin, pathname } = url
    const wanted = pictureAt(pathname)

    if (wanted !== null) {
      const png = await stamp(path => env.ASSETS.fetch(new URL(path, origin)), sheet as unknown as Sheet, pixels, wanted)

      return png === null
        ? answer(404, { error: 'not found' })
        : new Response(png, {
            headers: { 'content-type': 'image/png', 'cache-control': 'public, max-age=31536000, immutable' },
          })
    }

    if (pathname === '/v1/report') {
      return report(request, env, origin)
    }

    if (pathname === '/v1/state') {
      return state(request, env)
    }

    if (pathname === '/v1/stats') {
      return stats(request, env)
    }

    if (pathname === '/v1/connect') {
      return connect(request, env, url)
    }

    if (pathname === '/v1/connect/web') {
      return webKey(request, env)
    }

    return pathname.startsWith('/connect/') ? signIn(request, env, url) : answer(404, { error: 'not found' })
  },
}
