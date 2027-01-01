// What Anthropic's server says about models, asked the way the CLI asks it. The login
// is attached by the engine through an opaque handle; this module never sees it.

import type { EngineInterface } from 'claude-code'

import { currentModels } from './alert'
import { connection, isWeb, watchOf } from './relay'

const API = 'https://api.anthropic.com/api'
/** One session looks at the other classes and the web for all; the next one may after this long. */
const TURN_MS = 55_000
/** How long the list of current models is good for. */
const LIST_MS = 3_600_000

export type ClientData = { atis?: unknown }

export const tokenOf = (data: ClientData | null | undefined): string =>
  typeof data?.atis === 'string' ? data.atis : ''

/** The live answer: the token in a bootstrap body ('' for none), or null when it has no client_data. */
export function tokenFromBootstrap(body: unknown): string | null {
  const cd = (body as { client_data?: unknown } | null)?.client_data

  return typeof cd === 'object' && cd !== null ? tokenOf(cd as ClientData) : null
}

async function get($: EngineInterface, path: string): Promise<unknown> {
  const auth = await $.session.authorize()

  if (auth === null) {
    return null
  }

  const { version } = await $.session.version()
  const res = await $.http.fetch(`${API}/${path}`, {
    method: 'GET',
    auth: auth.handle,
    headers: {
      'Content-Type': 'application/json',
      'User-Agent': `claude-code/${version}`,
      'anthropic-beta': 'oauth-2025-04-20',
    },
  })

  return res.ok ? JSON.parse(res.text) : null
}

/** The model's routing token now, '' for none; null when the server gave no answer. */
export async function liveToken($: EngineInterface, model: string, { ofWeb = false } = {}): Promise<string | null> {
  // The web has routing tokens of its own, and a session there may ask for no others.
  const entrypoint = ofWeb || (await isWeb($)) ? 'remote' : 'cli'

  return tokenFromBootstrap(
    await get($, `claude_cli/bootstrap?entrypoint=${entrypoint}&model=${encodeURIComponent(model)}`),
  )
}

type Listed = { at: number; models: string[] }

export async function watchedModels($: EngineInterface): Promise<string[]> {
  return ((await $.store.get('models')) as Listed | undefined)?.models ?? []
}

/** The current models, asked for once an hour; the last known ones while there is no answer. */
async function freshModels($: EngineInterface, now: number): Promise<string[]> {
  const known = (await $.store.get('models')) as Listed | undefined

  if (known !== undefined && now - known.at < LIST_MS) {
    return known.models
  }

  const models = currentModels(await get($, 'model_selector/cc').catch(() => null))

  if (models.length === 0) {
    return known?.models ?? []
  }

  await $.store.set('models', { at: now, models } satisfies Listed)

  return models
}

type Tokens = Record<string, string>

async function tokensOf($: EngineInterface, models: readonly string[], ofWeb: boolean): Promise<Tokens> {
  const found = await Promise.all(
    models.map(async model => [model, await liveToken($, model, { ofWeb }).catch(() => null)] as const),
  )

  return Object.fromEntries(found.filter((entry): entry is [string, string] => entry[1] !== null))
}

/**
 * The tokens of the watched models besides `selected`, and those the web has, for
 * someone who would hear about it. None when it is another session's turn, or when
 * another computer does this for all.
 */
export async function lookAround($: EngineInterface, selected: string): Promise<{ others: Tokens; web: Tokens }> {
  const nothing = { others: {}, web: {} }

  if ((await watchOf($)) === 'elsewhere') {
    return nothing
  }

  const now = await $.clock.now()
  const turn = await $.store.get('turn', { isVersioned: true })

  if (typeof turn.value === 'number' && now - turn.value < TURN_MS && now >= turn.value) {
    return nothing
  }

  if (!(await $.store.set('turn', now, { ifVersion: turn.version })).isSet) {
    return nothing
  }

  const models = await freshModels($, now)
  const isForWeb = !(await isWeb($)) && (await connection($)) !== undefined
  const [others, web] = await Promise.all([
    tokensOf($, models.filter(model => model !== selected), false),
    isForWeb ? tokensOf($, models, true) : {},
  ])

  return { others, web }
}
