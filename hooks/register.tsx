import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { RoutingStatus } from '../types'
import { inOrder, normaliseModel, routingId } from './alert'
import { runCommand } from './command'
import { testHeaders } from './effort'
import { checkIn, sayGoodbye } from './relay'
import { NEW } from './rules'
import type { Track } from './rules'
import { drawSetup, SETUP_PANE } from './setup'
import { liveToken, lookAround, tokenOf } from './server'
import type { ClientData } from './server'
import { recall, track, trackOf } from './track'
import { trackWeb } from './web'

// Whether the selected model is routed to another variant. First the server's own
// answer: the same bootstrap request the CLI sends at launch (GET /api/claude_cli/
// bootstrap?entrypoint=cli&model=<id>), checked at once on a model switch and then
// every 60 s; each check restarts the countdown, so the cycle that was due right
// after a switch is skipped. `client_data.atis` is the routing token (the CLI sends
// it as `x-cc-atis`). A token alone proves nothing, so the effort test (effort.ts)
// has the last word; track.ts runs it and sends the alerts. The other classes are
// followed the same way behind the scenes (server.ts), and so is the web (web.ts); the
// row is about the selected model alone.
// The login is attached by the engine through an opaque handle; this module never
// sees it.
// When the live call fails, the newest cached slot in ~/.claude.json stands in.
// The row also ends with the session-cost mod's figure, when that mod is loaded.

const LIME = '#32CD32'
const RED = '#FF3B30'
const LIVE_EVERY_MS = 60_000
const LIVE_TIMEOUT_MS = 15_000

const status = atom({ plugin: 'routing-status', key: 'status' } as const, null)
const cost = atom({ plugin: 'session-cost', key: 'parts' } as const, null)

type Slot = {
  at?: number
  model?: string
  org?: string
  data?: ClientData | null
}

/** The fallback: the token in the newest cached slot for the model, or null with no slot. */
export function tokenFromCache(config: unknown, model: string): string | null {
  const c = (config ?? {}) as {
    oauthAccount?: { organizationUuid?: string }
    clientDataCacheSlots?: Record<string, Slot>
  }
  const org = c.oauthAccount?.organizationUuid
  const slots = Object.values(c.clientDataCacheSlots ?? {}).filter(
    (s): s is Slot =>
      typeof s === 'object' &&
      s !== null &&
      typeof s.model === 'string' &&
      (org === undefined || s.org === undefined || s.org === org),
  )
  const exact = slots.filter(s => s.model === model)
  // An alias such as "opus" matches the ids that start with it.
  const pool = exact.length > 0 ? exact : slots.filter(s => s.model!.startsWith(model))
  const newest = [...pool].sort((a, b) => (b.at ?? 0) - (a.at ?? 0))[0]

  return newest === undefined ? null : tokenOf(newest.data)
}

/** What to show for a token, by what the effort test found for its ID. */
export function statusOf(
  token: string | null,
  known: Track,
  model: string,
  source: RoutingStatus['source'],
): RoutingStatus {
  if (token === null || token === '') {
    return { kind: token === null ? 'unknown' : 'not-routed', model, source }
  }

  const { tested } = known
  const verdict = tested?.id === routingId(token) ? tested.verdict : undefined
  const kinds = { routed: 'routed', same: 'not-routed', unclear: 'unconfirmed' } as const

  return { kind: verdict === undefined ? 'checking' : kinds[verdict], model, source }
}

async function checkCache($: EngineInterface, model: string): Promise<string | null> {
  const home = await $.env.get('HOME')

  return tokenFromCache(JSON.parse(await $.fs.read(`${home}/.claude.json`)), model)
}

// Poll bookkeeping. A reload starts it over, which only means one early check.
const poll: {
  lastModel?: string
  chain: Promise<void>
  timer?: { cancel: () => void }
  pinned?: string
} = { chain: Promise.resolve() }

/**
 * "routed to <Family> Next" / "not routed to <Family> Next", the family read off
 * the selected model's id ("claude-sonnet-5-5" → "Sonnet", "claude-3-5-sonnet-…"
 * → "Sonnet"). "Next" is a label for where routed traffic goes; the server does
 * not name that model.
 */
export function routingLabel(model: string, isRouted: boolean): string {
  const word = isRouted ? 'routed' : 'not routed'
  const family = model.split('-').find(part => part !== 'claude' && /^[a-z]+$/.test(part))

  return family === undefined
    ? word
    : `${word} to ${family.charAt(0).toUpperCase()}${family.slice(1)} Next`
}

function label(s: RoutingStatus): string {
  switch (s.kind) {
    case 'unknown':
      return 'routing unknown'
    case 'checking':
      return 'testing routing…'
    case 'unconfirmed':
      return `${routingLabel(s.model, true)} (unconfirmed)`
    default:
      return routingLabel(s.model, s.kind === 'routed')
  }
}

/**
 * The words for viewers that take plain text alone, such as the web. Without the row's
 * colours, the two answers are told apart by naming a model only when there is one.
 */
export function plainLabel(s: RoutingStatus): string {
  const word = s.kind === 'not-routed' ? 'not routed' : label(s)

  return s.kind !== 'unknown' && s.source === 'cached' ? `${word} (cached)` : word
}

/**
 * The coloured row is drawn by the terminal REPL alone. A session no terminal
 * draws (a daemon background session reports no surfaces), or one with another
 * viewer attached, gets the same words pinned with `$.ui.status` as well.
 */
async function pin(
  $: EngineInterface,
  s: RoutingStatus | null,
  spent: readonly { text: string }[] | null,
): Promise<void> {
  // No terminal REPL among the surfaces (a daemon session reports none at all),
  // or another viewer beside it: the coloured row alone would not be seen.
  const surfaces = await $.session.surfaces().catch((): readonly string[] => [])
  const wantsPin = !surfaces.includes('terminal') || surfaces.some(x => x !== 'terminal')
  const tail = spent === null ? '' : ` · ${spent.map(part => part.text).join('')}`
  const text = wantsPin && s !== null ? plainLabel(s) + tail : undefined

  if (text !== poll.pinned) {
    poll.pinned = text
    $.ui.status(text)
  }
}

type CheckOptions = {
  /** The model to check; the session's own when absent. */
  model?: string
  /** Skip the live call when the model is the one checked last. */
  onlyIfChanged?: boolean
}

/** Restarts the one 60 s countdown: whatever was due next is dropped. */
function schedule($: EngineInterface): void {
  poll.timer?.cancel()
  poll.timer = $.clock.after(LIVE_EVERY_MS, () => {
    void check($)
  })
}

async function liveWithTimeout($: EngineInterface, model: string): Promise<string | null> {
  return Promise.race([
    liveToken($, model).catch(() => null),
    $.clock.sleep(LIVE_TIMEOUT_MS).then(() => null),
  ])
}

async function show($: EngineInterface, next: RoutingStatus): Promise<void> {
  if (JSON.stringify(await read($, status)) !== JSON.stringify(next)) {
    await update($, status, () => next)
  }

  await pin($, next, await read($, cost))
}

/** The latest check whose models are still to be tested; a newer one takes its place. */
let waiting: { model: string; token: string | null } | undefined
let isFollowing = false

/**
 * Test and alert behind the scenes, one model after the other: the selected one, and
 * the current one of every other class, here and on the web, unless another session or
 * computer does those.
 */
async function follow($: EngineInterface, model: string, token: string | null): Promise<void> {
  waiting = { model, token }

  if (isFollowing) {
    return
  }

  isFollowing = true

  try {
    while (waiting !== undefined) {
      const round: { model: string; token: string | null } = waiting
      waiting = undefined
      await checkIn($).catch(() => undefined)
      await recall($).catch(() => undefined)
      const { others: tokens, web } = await lookAround($, round.model).catch(
        (): Awaited<ReturnType<typeof lookAround>> => ({ others: {}, web: {} }),
      )

      if (round.token !== null) {
        tokens[round.model] = round.token
      }

      for (const next of inOrder([...new Set([round.model, ...Object.keys(tokens)])])) {
        await followOne($, next, tokens[next]).catch(() => undefined)
      }

      for (const next of inOrder(Object.keys(web))) {
        await trackWeb($, next, web[next]!).catch(() => undefined)
      }
    }
  } finally {
    isFollowing = false
  }
}

async function followOne($: EngineInterface, model: string, token: string | undefined): Promise<void> {
  if (token === undefined) {
    return
  }

  await track($, model, token)

  // What came out is shown, unless the person has moved on to another model.
  if (poll.lastModel === model) {
    await show($, statusOf(token, await trackOf($, model), model, 'live'))
  }
}

async function run($: EngineInterface, options: CheckOptions): Promise<void> {
  let isSkipped = false

  try {
    const model = normaliseModel(options.model ?? (await $.session.model()))
    isSkipped = options.onlyIfChanged === true && model === poll.lastModel

    if (!isSkipped) {
      poll.lastModel = model

      const live = await liveWithTimeout($, model)
      const token = live ?? (await checkCache($, model).catch(() => null))
      const known = await trackOf($, model).catch(() => NEW)
      await show($, statusOf(token, known, model, live === null ? 'cached' : 'live'))

      void follow($, model, live).catch(() => undefined)
    } else {
      // A viewer may have attached since the last check.
      await pin($, await read($, status), await read($, cost))
    }
  } catch {
    // A failed check leaves the last answer on screen; the countdown retries.
  } finally {
    if (!isSkipped) {
      schedule($)
    }
  }
}

/** Checks run one at a time, in the order asked: a switch is never lost to one in flight. */
function check($: EngineInterface, options: CheckOptions = {}): Promise<void> {
  poll.chain = poll.chain.then(() => run($, options))

  return poll.chain
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    const started = await next(e)
    await $.command.register({
      name: 'routing',
      description: 'Shows your routing and connects your Discord for alerts',
      argumentHint: '[setup | web | watch | profile | disconnect]',
      immediate: true,
    })
    await check($)

    return started
  })

  // Heard only as this mod is removed or turned off; an update or a reload is no end.
  on('session.end', async ($, e, next) => {
    if (e.reason === 'unload') {
      await sayGoodbye($).catch(() => undefined)
    }

    return next(e)
  })

  on('command.run', { command: 'routing' }, async ($, e) => ({
    text: await runCommand($, e.args, normaliseModel(await $.session.model())).catch(
      (error: unknown) => `Something went wrong: ${error instanceof Error ? error.message : 'unknown error'}`,
    ),
    // For the person alone: the model has no use for it.
    isTextDisplayOnly: true,
  }))

  // Sets or removes the routing ID on the effort test's own two requests, nothing else.
  on('http.fetch', ($, e, next) => {
    const headers = testHeaders(e.url, e.init)

    return next(headers === undefined ? e : { ...e, init: { ...e.init, headers } })
  }).catch(($, e, next) => next(e))

  on('ui.render', { component: 'Pane', requestId: SETUP_PANE }, ($, e) => drawSetup($, e))

  // /model, the picker, an SDK set_model, a fallback or a resume: check the new
  // model at once (not awaited, so the switch itself is not held up).
  on('classic.PostModelSwitch', async ($, e, next) => {
    const switched = await next(e)
    void check($, { model: e.to_model })

    return switched
  }).catch(($, e, next) => next(e))

  // /clear and /resume drop the answer on screen: check again, not in 60 s.
  on('classic.SessionStart', async ($, e, next) => {
    const started = await next(e)

    if (e.source === 'clear' || e.source === 'resume') {
      void check($)
    }

    return started
  }).catch(($, e, next) => next(e))

  // A safety net for a switch no event announced: a local model read, and the
  // live call only when the model differs from the one checked last.
  on('prompt.submit', async ($, e, next) => {
    const sent = await next(e)
    void check($, { onlyIfChanged: true })

    return sent
  }).catch(($, e, next) => next(e)) // never let the status check hold up a prompt

  // The pinned words are not a drawing, so a new figure has to be pinned by hand.
  on('state.set', { plugin: 'session-cost', key: 'parts' }, async ($, e, next) => {
    const written = await next(e)
    await pin($, await read($, status), Array.isArray(e.value) ? e.value : null)

    return written
  }).catch(($, e, next) => next(e))

  on('ui.render', { component: 'StatusLine' }, async ($, e, next) => {
    const s = await read($, status)
    const spent = await read($, cost)

    if (s === null || e.props.maxRows === 0) {
      return next(e)
    }

    const { Box, Text } = $.ui.resolve(e)
    const words =
      s.kind === 'routed' || s.kind === 'not-routed' ? (
        <Text color={s.kind === 'routed' ? LIME : RED} weight="bold">{label(s)}</Text>
      ) : (
        <Text dimColor>{label(s)}</Text>
      )

    // Keep what sits beneath (a statusLine command, other mods), our row under it.
    // One Text for the whole row: a narrow window wraps it between words, where
    // separate ones would each shrink into a column of their own.
    return (
      <Box flexDirection="column">
        {await next(e)}
        <Box>
          <Text>
            {words}
            {s.kind !== 'unknown' && s.source === 'cached' && <Text dimColor> (cached)</Text>}
            {spent !== null && <Text dimColor> · </Text>}
            {spent !== null &&
              spent.map(part => <Text color={part.color}>{part.text}</Text>)}
          </Text>
        </Box>
      </Box>
    )
  })
}
