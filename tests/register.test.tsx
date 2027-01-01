import { expect, mock, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'
import type { On } from 'claude-code'

const ORG = 'org-1'
const CONFIG = JSON.stringify({
  oauthAccount: { organizationUuid: ORG },
  clientDataCacheSlots: {
    a: { at: 1, model: 'claude-opus-5-5', org: ORG, data: { atis: 'old0000000000000' } },
    b: { at: 3, model: 'claude-opus-5-5', org: ORG, data: { cedar_basin: 'x' } },
    c: { at: 2, model: 'claude-sonnet-5-5', org: ORG, data: { atis: '71be03d95ca8f264' } },
    d: { at: 9, model: 'claude-sonnet-5-5', org: 'someone-else', data: {} },
  },
})

/** What the store holds for a model once the effort test confirmed an ID. */
const routed = (id: string) => ({
  state: 'routed',
  routing: { id, effort: 25, standard: 40 },
  tested: { verdict: 'routed', id, effort: 25, standard: 40, at: 0 },
  queue: [],
})

const LINE = {
  plugin: 'routing-status',
  component: 'StatusLine',
  surface: 'terminal',
  props: { text: null, isManaged: false, isWorking: false, maxRows: 5, columns: 120 },
} as const

type Live = { status: number; body?: unknown }

type World = {
  /** Effort test requests made, by model. */
  asked: string[]
  /** Reports that reached the relay, with the headers that say who sent them. */
  reports: { body: Record<string, unknown>; key?: string; connection?: string }[]
  /** What the relay answers to a report. */
  relay: { status: number; body: object }
  /** Sign-ins: links handed out, how they stand, and the tokens given up again. */
  links: number
  state: 'pending' | 'connected' | 'expired'
  gone: string[]
  /** Tokens that checked in, and what the relay says to that; 0: it cannot be reached. */
  present: string[]
  presence: number
  /** In how many other places the person is signed in; web keys handed out, and whether an old one still works. */
  others: number
  webKeys: number
  keyWorks: boolean
  /** Where the person's web sessions stood, as the relay remembers it; null: it cannot say. */
  before: Record<string, object> | null
  /** The routing IDs the web has, by model (null: no answer), and how often a terminal looked. */
  web: Record<string, string> | null
  webLooks: number
  /** Which computer does the checks, as the relay says at each check-in, and what it was asked for. */
  watch?: string
  chosen: string[]
  /** The profile of this place, as the relay knows it, and those its web key was given. */
  profile?: string | undefined
  webNames: string[]
  copied: string[]
  canCopy: boolean
  logs: string[]
  /** Panes closed. */
  closed: string[]
}

const RELAY = 'https://relay.example'
const POSTED = { status: 200, body: { posted: true, reason: 'owner' } }

const world = (over: Partial<World> = {}): World => ({
  asked: [],
  reports: [],
  relay: POSTED,
  links: 0,
  state: 'pending',
  gone: [],
  present: [],
  presence: 200,
  others: 0,
  webKeys: 0,
  keyWorks: true,
  before: {},
  web: {},
  webLooks: 0,
  chosen: [],
  webNames: [],
  copied: [],
  canCopy: true,
  logs: [],
  closed: [],
  ...over,
})

type Opts = {
  w?: World
  store?: Record<string, unknown>
  /** The owner's key file; absent for a public user. */
  key?: string
  relayUrl?: string
  /** Variables of the environment, such as those of a web session. */
  env?: Record<string, string>
  /** False: nothing here can show a pane. */
  hasPanes?: false
  seen?: string[]
  surfaces?: readonly string[]
  pins?: (string | undefined)[]
  /** The models that /model lists, and their routing IDs; absent: the list cannot be read. */
  models?: Record<string, string>
  /** What a model answers to the effort question; '40' where not given. */
  says?: Record<string, string>
  /** The session's model, changeable mid-test as /model would. */
  session?: { model: string }
}

function engine(
  on: On,
  model: string,
  live: Live,
  { seen = [], surfaces = ['terminal'], pins = [], session = { model }, ...rest }: Opts = {},
) {
  const { w = world(), store = {}, key, relayUrl = '' } = rest
  const clock = mock.clock(on)
  mock.store(on, store)
  mock.env(on, { HOME: '/home/u', ROUTING_STATUS_RELAY: relayUrl, ...rest.env })
  on('ui.copy', (_, e) => {
    w.copied.push(e.text)

    return { value: w.canCopy ? { isCopied: true } : { isCopied: false, reason: 'unanswered' } } as never
  })
  on('ui.toast', () => ({ value: undefined }) as never)
  on('ui.open', () => ({ value: { isPlaced: rest.hasPanes !== false } }) as never)
  on('ui.close', (_, e) => {
    w.closed.push(e.id)

    return { value: undefined } as never
  })
  on('command.register', (_, e) => ({ value: { name: e.name } }) as never)
  on('ui.log', (_, e) => {
    w.logs.push(e.text)

    return { value: undefined }
  })
  // The kit cannot send these on as the engine does, so the header hook never runs
  // and every test is unclear: verdicts are seeded in the store instead.
  on('model.complete', (_, e) => {
    w.asked.push(e.model)

    return { value: { isAnswered: true, text: rest.says?.[e.model] ?? '40', usage: {} } } as never
  })
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.end', () => ({ sessionId: 's' }) as never)
  on('classic.PostModelSwitch', () => ({}))
  on('classic.SessionStart', () => ({}))
  on('session.surfaces', () => ({ value: surfaces as readonly ('terminal' | 'desktop' | 'vscode' | 'mobile')[] }))
  on('ui.status', (_, e) => {
    pins.push(e.text)

    return { value: undefined }
  })
  on('session.model', () => ({ value: session.model }))
  on('session.version', () => ({ value: { version: '2.1.332', base: '2.1.332' } }))
  // As the engine does it: only the last four handles are good for a request.
  let handles = 0
  on('session.authorize', () => {
    handles += 1

    return { value: { handle: `h${handles}`, kind: 'bearer' as const } }
  })
  on('fs.read', (_, e) =>
    e.path === '/home/u/.claude.json'
      ? { value: CONFIG }
      : key !== undefined && e.path === '/home/u/.claude/routing-status/owner-key'
        ? { value: `${key}\n` }
        : { deny: 'ENOENT' })
  on('http.fetch', (_, e) => {
    const reply = (status: number, text: string) => ({
      value: { status, ok: status >= 200 && status < 300, headers: {}, text },
    })
    const headers = e.init?.headers ?? {}

    if (e.init?.auth !== undefined && Number(String(e.init.auth).slice(1)) <= handles - 4) {
      return { deny: 'unknown auth handle' }
    }

    if (e.url === `${RELAY}/v1/connect/web`) {
      w.webKeys += 1

      return reply(200, JSON.stringify({ token: `web-${w.webKeys}` }))
    }

    const [path, query = ''] = e.url.split('?')

    if (path === `${RELAY}/v1/connect`) {
      const connection = headers['x-connection']

      if (e.init?.method === 'PUT' && connection?.startsWith('web-')) {
        w.webNames.push(...new URLSearchParams(query).getAll('profile'))

        return reply(w.keyWorks ? 200 : 401, '{}')
      }

      if (e.init?.method === 'POST') {
        w.links += 1

        return reply(200, JSON.stringify({ url: `${RELAY}/connect/link${w.links}`, code: '4821', token: `token-${w.links}` }))
      }

      if (e.init?.method === 'PUT') {
        w.present.push(connection!)

        const asks = new URLSearchParams(query)

        if (asks.has('watch') === asks.has('place') || asks.has('watch') !== (rest.env?.['CLAUDE_CODE_REMOTE'] === undefined)) {
          throw new Error('only a computer has a part in who does the checks')
        }

        if (query !== 'place=web' && query !== 'watch=auto') {
          w.chosen.push(query)
        }

        if (w.presence === 200 && asks.has('profile')) {
          w.profile = asks.get('profile') || undefined
        }

        return w.presence === 0 ? { deny: 'unreachable' } : reply(w.presence, JSON.stringify({ watch: w.watch, profile: w.profile }))
      }

      if (e.init?.method === 'DELETE') {
        w.gone.push(`${connection}${e.url.endsWith('?all=1') ? ' everywhere' : ''}`)

        return reply(200, '{}')
      }

      return reply(200, JSON.stringify({ state: w.state, others: w.others, ...(w.state === 'connected' && { name: 'ann' }) }))
    }

    if (e.url === `${RELAY}/v1/state`) {
      return w.before === null ? { deny: 'unreachable' } : reply(200, JSON.stringify({ routed: w.before }))
    }

    if (e.url === `${RELAY}/v1/stats`) {
      return headers['authorization'] === 'Bearer k'
        ? reply(w.relay.status, JSON.stringify({ people: 1_042, computers: 1_200, webKeys: 1, lately: 37 }))
        : reply(401, '{}')
    }

    if (e.url.startsWith(RELAY)) {
      const { authorization, 'x-connection': connection } = headers

      if (w.relay.status === 200) {
        w.reports.push({
          body: JSON.parse(e.init?.body as string),
          ...(authorization && { key: authorization }),
          ...(connection && { connection }),
        })
      }

      return reply(w.relay.status, JSON.stringify(w.relay.body))
    }

    if (e.url === 'https://api.anthropic.com/api/model_selector/cc') {
      const models = Object.keys(rest.models ?? {}).map(id => ({ id, section: 'main' }))

      return reply(rest.models === undefined ? 404 : 200, JSON.stringify({ model_selector_config: [{ id: 'cc', models }] }))
    }

    const asked = /model=([\w.-]+)/.exec(e.url)?.[1] ?? ''

    // A terminal that looks at the web.
    if (e.url.includes('entrypoint=remote') && rest.env?.['CLAUDE_CODE_REMOTE'] === undefined) {
      w.webLooks += 1

      if (w.web === null) {
        return reply(500, '{}')
      }

      const atis = w.web[asked]

      return reply(200, JSON.stringify({ client_data: atis === undefined ? {} : { atis } }))
    }

    if (rest.models !== undefined && asked !== session.model && asked in rest.models) {
      seen.push(asked)
      const atis = rest.models[asked]

      return reply(200, JSON.stringify({ client_data: atis === '' ? {} : { atis } }))
    }

    seen.push(`${e.url} auth=${e.init?.auth} ua=${e.init?.headers?.['User-Agent']}`)

    return {
      value: {
        status: live.status,
        ok: live.status >= 200 && live.status < 300,
        headers: {},
        text: JSON.stringify(live.body ?? {}),
      },
    }
  })

  return clock
}

async function label($: Engine) {
  const ui = await $.ui.mount(LINE)
  const texts = await ui.findAll({ type: 'Text' })
  await ui.unmount()

  // The first is the row that holds the others.
  return texts.slice(1).map(t => ({ text: t.text, color: t.props.color }))
}

const START = { cwd: '/', surface: 'terminal', isInteractive: true } as const

test('a confirmed routing ID shows routed in lime', async ($, on) => {
  const seen: string[] = []
  const clock = engine(on, 'claude-sonnet-5-5[1m]', {
    status: 200,
    body: { client_data: { atis: '71be03d95ca8f264' } },
  }, { seen, store: { 'model:claude-sonnet-5-5': routed('71be03d95ca8f264') } })
  await $.session.start(START)
  await clock.settle()

  expect(await label($)).toEqual([{ text: 'routed to Sonnet Next', color: '#32CD32' }])
  expect(seen).toEqual([
    'https://api.anthropic.com/api/claude_cli/bootstrap?entrypoint=cli&model=claude-sonnet-5-5 auth=h1 ua=claude-code/2.1.332',
  ])
})

test('the live answer wins over a cached atis', async ($, on) => {
  engine(on, 'claude-sonnet-5-5', { status: 200, body: { client_data: { cedar_basin: 'x' } } })
  await $.session.start(START)

  expect(await label($)).toEqual([{ text: 'not routed to Sonnet Next', color: '#FF3B30' }])
})

test('a failed live call falls back to the cache and the last verdict, marked (cached)', async ($, on) => {
  engine(on, 'claude-sonnet-5-5', { status: 500 }, { store: { 'model:claude-sonnet-5-5': routed('71be03d95ca8f264') } })
  await $.session.start(START)

  expect((await label($)).map(t => t.text)).toEqual(['routed to Sonnet Next', ' (cached)'])
})

test('the family comes from the selected model: Opus, in the row and the pinned text', async ($, on) => {
  const pins: (string | undefined)[] = []
  const clock = engine(on, 'claude-opus-5-5', { status: 200, body: { client_data: { atis: 'c4f29a6e10d7b583' } } },
    { surfaces: [], pins, store: { 'model:claude-opus-5-5': routed('c4f29a6e10d7b583') } })
  await $.session.start(START)
  await clock.settle()

  expect(await label($)).toEqual([{ text: 'routed to Opus Next', color: '#32CD32' }])
  expect(pins.at(-1)).toBe('routed to Opus Next')
})

test('an old-style id still names its family', async ($, on) => {
  const clock = engine(on, 'claude-3-5-sonnet-20241022', { status: 200, body: { client_data: { atis: 'x' } } },
    { store: { 'model:claude-3-5-sonnet-20241022': routed('x') } })
  await $.session.start(START)
  await clock.settle()

  expect((await label($)).map(t => t.text)).toEqual(['routed to Sonnet Next'])
})

test('no live answer and no cached slot is unknown', async ($, on) => {
  engine(on, 'claude-haiku-5-5', { status: 401 })
  await $.session.start(START)

  expect((await label($)).map(t => t.text)).toEqual(['routing unknown'])
})

test('a plain terminal session pins nothing (no duplicate row)', async ($, on) => {
  const pins: (string | undefined)[] = []
  engine(on, 'claude-opus-5-5', { status: 200, body: { client_data: {} } }, { pins })
  await $.session.start(START)

  expect(pins).toEqual([])
  expect(await label($)).toEqual([{ text: 'not routed to Opus Next', color: '#FF3B30' }])
})

test('a session no terminal draws (daemon: no surfaces) pins the words', async ($, on) => {
  const pins: (string | undefined)[] = []
  engine(on, 'claude-opus-5-5', { status: 200, body: { client_data: {} } }, { surfaces: [], pins })
  await $.session.start(START)

  expect(pins).toEqual(['not routed'])
})

test('a model switch checks at once and restarts the 60 s countdown', async ($, on) => {
  const seen: string[] = []
  const session = { model: 'claude-opus-5-5' }
  const clock = engine(on, 'claude-opus-5-5', { status: 200, body: { client_data: {} } }, { seen, session })
  const models = () => seen.map(line => /model=([\w.-]+)/.exec(line)?.[1])

  await $.session.start(START) // t = 0: opus
  await clock.advance(50_000) // t = 50 s

  session.model = 'claude-sonnet-5-5'
  await $.classic.PostModelSwitch({
    from_model: 'claude-opus-5-5',
    to_model: 'claude-sonnet-5-5',
    requested_model: 'sonnet',
    source: 'command',
    context_tokens: 0,
    prompt_cache_warm: false,
    cache_ttl: '5m',
    estimated_cache_write_usd: 0,
    pricing: 'default',
  })
  await clock.settle()
  expect(models()).toEqual(['claude-opus-5-5', 'claude-sonnet-5-5']) // at once, t = 50 s
  expect(await label($)).toEqual([{ text: 'not routed to Sonnet Next', color: '#FF3B30' }])

  await clock.advance(10_000) // t = 60 s: the old cycle's slot, skipped
  expect(models()).toHaveLength(2)

  await clock.advance(50_000) // t = 110 s: 60 s after the switch
  expect(models()).toEqual(['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-sonnet-5-5'])
})

test('a prompt with the model unchanged makes no live call', async ($, on) => {
  const seen: string[] = []
  const clock = engine(on, 'claude-opus-5-5', { status: 200, body: { client_data: {} } }, { seen })
  on('prompt.submit', (_, e) => ({ text: e.text }))
  await $.session.start(START)

  await $.prompt.submit({ text: 'hi' } as never)
  await clock.settle()
  expect(seen).toHaveLength(1)
})

const SPENT = { plugin: 'session-cost', key: 'parts' } as const

test('the session-cost figure ends the same row', async ($, on) => {
  engine(on, 'claude-opus-5-5', { status: 200, body: { client_data: {} } })
  const parts = [{ text: '≈$1.23 · ' }, { text: '━━', color: 'rate_limit_fill' }]
  on('state.get', SPENT, () => ({ value: { value: parts, version: 1 } }))
  await $.session.start(START)

  expect((await label($)).find(t => t.color === 'rate_limit_fill')?.text).toBe('━━')

  // One row: the routing words and the figure share their parent Box.
  const ui = await $.ui.mount(LINE)
  const rows = (await ui.findAll({ type: 'Box' })).map(box => box.text)
  await ui.unmount()
  expect(rows).toContain('not routed to Opus Next · ≈$1.23 · ━━')
})

test('the pinned words carry the figure too', async ($, on) => {
  const pins: (string | undefined)[] = []
  engine(on, 'claude-opus-5-5', { status: 200, body: { client_data: {} } }, { surfaces: [], pins })
  on('state.get', SPENT, () => ({ value: { value: [{ text: '≈$0.4200' }], version: 1 } }))
  await $.session.start(START)

  expect(pins).toEqual(['not routed · ≈$0.4200'])
})

test('/clear checks again at once; a compaction does not', async ($, on) => {
  const seen: string[] = []
  const clock = engine(on, 'claude-opus-5-5', { status: 200, body: { client_data: {} } }, { seen })
  await $.session.start(START)

  await $.classic.SessionStart({ source: 'compact' })
  await clock.settle()
  expect(seen).toHaveLength(1)

  await $.classic.SessionStart({ source: 'clear' })
  await clock.settle()
  expect(seen).toHaveLength(2)
})

test('the row is one Text, so a narrow window wraps it as a sentence', async ($, on) => {
  engine(on, 'claude-opus-5-5', { status: 500 })
  on('state.get', SPENT, () => ({ value: { value: [{ text: '≈$1.23' }], version: 1 } }))
  await $.session.start(START)
  const ui = await $.ui.mount(LINE)
  const [row] = await ui.findAll({ type: 'Text' })
  await ui.unmount()

  expect(row?.text).toBe('not routed to Opus Next (cached) · ≈$1.23')
})

// ---- the alerts

const A = 'aaaaaaaaaaaaaaaa'
const M = 'claude-opus-5-5'
const live = (atis?: string): Live => ({ status: 200, body: { client_data: atis === undefined ? {} : { atis } } })
const FACTS = { model: M, id: A, effort: 25, standard: 40 }
const ANN = { connection: { token: 'ann-token', name: 'ann' } }

/** A store right after a confirmed test, the alert still to be sent. */
const fresh = (more: object = {}) => ({
  [`model:${M}`]: { ...routed(A), queue: [{ event: 'routed', ...FACTS, at: 0 }], ...more },
})
const run = async ($: Engine, args: string) =>
  (await $.command.run({ command: 'routing', args } as never)).text ?? ''

test('an ID with the standard effort number shows not routed', async ($, on) => {
  const tested = { verdict: 'same', id: A, effort: 40, standard: 40, at: 0 }
  engine(on, M, live(A), { store: { [`model:${M}`]: { state: 'standard', queue: [], tested } } })
  await $.session.start(START)

  expect(await label($)).toEqual([{ text: 'not routed to Opus Next', color: '#FF3B30' }])
  const said = await run($, '')
  expect(said).toContain('Opus 5.5: standard.')
  expect(said).toContain(`standard. Has routing ID ${A} but normal effort value.`)
})

test('a test whose requests did not get their headers is unclear and alerts nobody', async ($, on) => {
  const w = world()
  const clock = engine(on, M, live(A), { w, key: 'k', relayUrl: RELAY })
  await $.session.start(START)
  await clock.settle()

  expect((await label($)).map(t => t.text)).toEqual(['routed to Opus Next (unconfirmed)'])
  await clock.advance(60_000)
  expect([w.asked.length, w.reports.length]).toEqual([2, 0])
})

test('no routing ID: no test request is made', async ($, on) => {
  const w = world()
  const clock = engine(on, M, live(), { w })
  await $.session.start(START)
  await clock.settle()

  expect(w.asked).toEqual([])
})

test('the owner is reported with the key and their Discord, once', async ($, on) => {
  const w = world()
  const clock = engine(on, M, live(A), { w, key: 'k', relayUrl: RELAY, store: { ...fresh(), ...ANN } })
  await $.session.start(START)
  await clock.settle()
  await clock.advance(180_000)

  expect(w.reports).toEqual([{ body: { event: 'routed', ...FACTS }, key: 'Bearer k', connection: 'ann-token' }])
  expect([w.asked.length, w.logs.length]).toEqual([0, 0])
})

test('someone connected: reported at once, and again when de-routed', async ($, on) => {
  const w = world()
  const bootstrap = live(A)
  const clock = engine(on, M, bootstrap, { w, relayUrl: RELAY, store: { ...fresh(), ...ANN } })
  await $.session.start(START)
  await clock.settle()
  expect(w.reports).toEqual([{ body: { event: 'routed', ...FACTS }, connection: 'ann-token' }])

  bootstrap.body = { client_data: {} }
  await clock.advance(60_000)
  expect(w.reports).toHaveLength(1)
  await clock.advance(60_000)
  expect(w.reports[1]).toEqual({ body: { event: 'standard', ...FACTS }, connection: 'ann-token' })
  expect(w.logs).toEqual([])
})

test('a failing bootstrap call is no news', async ($, on) => {
  const w = world()
  const bootstrap = live(A)
  const clock = engine(on, M, bootstrap, { w, relayUrl: RELAY, store: { [`model:${M}`]: routed(A), ...ANN } })
  await $.session.start(START)
  bootstrap.status = 500
  await clock.advance(600_000)

  expect(w.reports).toEqual([])
})

test('someone not signed in: nothing is sent and nothing is said, however long it takes', async ($, on) => {
  const w = world()
  const clock = engine(on, M, live(A), { w, relayUrl: RELAY, store: fresh() })
  await $.session.start(START)
  await clock.settle()
  await clock.advance(1_200_000)

  expect([w.logs, w.reports]).toEqual([[], []])
  const said = await run($, '')
  expect(said).toContain('Discord: not connected, so no alerts are posted.')
  expect(said).not.toContain('waiting')
})

test('signing in while routed: the alert that had nobody to mention goes out now', async ($, on) => {
  const w = world()
  const clock = engine(on, M, live(A), { w, relayUrl: RELAY, store: fresh() })
  await $.session.start(START)
  await clock.settle()
  await run($, 'setup')
  w.state = 'connected'
  await clock.advance(63_000)
  expect(w.reports).toEqual([{ body: { event: 'routed', ...FACTS }, connection: 'token-1' }])
})

test('routed and de-routed before signing in: that is over, and nothing is sent', async ($, on) => {
  const w = world()
  const clock = engine(on, M, live(), { w, relayUrl: RELAY, store: fresh() })
  await $.session.start(START)
  await clock.settle()
  await clock.advance(120_000)
  await run($, 'setup')
  w.state = 'connected'
  await clock.advance(120_000)
  expect(w.reports).toEqual([])
})

test('the relay down: the alert waits and goes out once when it is back', async ($, on) => {
  const w = world({ relay: { status: 503, body: {} } })
  const clock = engine(on, M, live(A), { w, relayUrl: RELAY, store: { ...fresh(), ...ANN } })
  await $.session.start(START)
  await clock.settle()
  await clock.advance(120_000)
  expect(w.reports).toEqual([])
  w.relay = POSTED
  await clock.advance(120_000)
  expect(w.reports).toHaveLength(1)
})

test('an alert queued by an older version, with its list of targets, still goes out', async ($, on) => {
  const w = world()
  const old = { ...routed(A), queue: [{ event: 'routed', ...FACTS, at: 0, to: ['central', '123'] }] }
  const clock = engine(on, M, live(A), { w, relayUrl: RELAY, store: { [`model:${M}`]: old, ...ANN } })
  await $.session.start(START)
  await clock.settle()

  expect(w.reports.map(r => r.body)).toEqual([{ event: 'routed', ...FACTS }])
})

test('another session holds the lease: this one neither tests nor sends until it runs out', async ($, on) => {
  const w = world()
  const store = { ...fresh({ leaseUntil: 90_000 }), ...ANN }
  const clock = engine(on, M, live(A), { w, relayUrl: RELAY, store })
  await $.session.start(START)
  await clock.settle()
  await clock.advance(60_000)
  expect(w.reports).toEqual([])

  await clock.advance(60_000)
  expect(w.reports).toHaveLength(1)
})

test('signed out on the relay: the person is told, and the alert waits for them to sign in again', async ($, on) => {
  const w = world({ relay: { status: 401, body: { error: 'not connected' } } })
  const clock = engine(on, M, live(A), { w, relayUrl: RELAY, store: { ...fresh(), ...ANN } })
  await $.session.start(START)
  await clock.settle()
  expect(w.logs.at(-1)).toContain('no longer connected, so no alerts are posted')

  w.relay = POSTED
  await clock.advance(120_000)
  expect(w.reports).toEqual([])
  expect(await run($, '')).toContain('Discord: not connected')
  await run($, 'setup')
  w.state = 'connected'
  await clock.advance(63_000)
  expect(w.reports.map(r => r.connection)).toEqual(['token-1'])
})

test('a wrong owner key is not taken for a lost sign-in', async ($, on) => {
  const w = world({ relay: { status: 401, body: { error: 'wrong key' } } })
  const clock = engine(on, M, live(A), { w, key: 'k', relayUrl: RELAY, store: { ...fresh(), ...ANN } })
  await $.session.start(START)
  await clock.settle()

  const said = await run($, '')
  expect(said).toContain('Discord: connected as @ann.')
  expect(said).toContain('Last alert: owner key refused.')
  expect(said).toContain('Alerts waiting to be sent: 1.')
})

test('/routing test says what is normal for the selected model: as last measured, or asked now', async ($, on) => {
  const w = world()
  const tested = { verdict: 'same', id: A, effort: 25, standard: 25, at: 0 }
  const session = { model: 'claude-opus-5-6' }
  const store = { 'model:claude-opus-5-6': { state: 'standard', queue: [], tested } }
  const says = { 'claude-fable-5-2': 'reasoning_effort: 80' }
  engine(on, session.model, live(), { w, key: 'k', relayUrl: RELAY, session, store, says })
  await $.session.start(START)

  await run($, 'test')
  expect(w.asked).toEqual([])
  session.model = 'claude-fable-5-2'
  await run($, 'test')
  expect(w.asked).toEqual(['claude-fable-5-2'])
  expect(w.reports.map(r => [r.body.model, r.body.effort, r.body.standard])).toEqual([
    ['claude-opus-5-6', 15, 25],
    ['claude-fable-5-2', 48, 80],
  ])
})

test('/routing test with a model that states no number uses the next one that does', async ($, on) => {
  const w = world()
  const says = { 'claude-haiku-5-5': "I don't have a number.", 'claude-opus-5-6': '25' }
  const store = { models: { at: 0, models: ['claude-opus-5-6'] } }
  engine(on, 'claude-haiku-5-5', live(), { w, key: 'k', relayUrl: RELAY, says, store })
  await $.session.start(START)

  expect(await run($, 'test')).toBe('Test alert: posted')
  expect(w.reports.map(r => [r.body.model, r.body.standard])).toEqual([['claude-opus-5-6', 25]])
})

test('/routing test sends nothing when no number can be read', async ($, on) => {
  const w = world()
  engine(on, 'claude-haiku-5-5', live(), { w, key: 'k', relayUrl: RELAY, says: { 'claude-haiku-5-5': 'None.' } })
  await $.session.start(START)

  expect(await run($, 'test')).toContain('No model gave its effort number')
  expect(w.reports).toEqual([])
})

// ---- the other classes

const OPUS = 'claude-opus-5-6'
const FABLE = 'claude-fable-5-2'
const SONNET = 'claude-sonnet-5-6'
const HAIKU = 'claude-haiku-5-5'
const ALL = { [SONNET]: 'cccccccccccccccc', [HAIKU]: 'dddddddddddddddd', [OPUS]: A, [FABLE]: 'bbbbbbbbbbbbbbbb' }

test('all classes get their IDs at once: tested one by one, Opus, Fable, then Sonnet, never Haiku', async ($, on) => {
  const w = world()
  const seen: string[] = []
  const clock = engine(on, SONNET, live(ALL[SONNET]), { w, seen, models: ALL })
  await $.session.start(START)
  await clock.settle()

  expect(w.asked).toEqual([OPUS, OPUS, FABLE, FABLE, SONNET, SONNET])
  expect(seen.filter(s => !s.includes('/'))).toEqual([OPUS, FABLE])
  // The row stays about the selected model.
  expect((await label($)).map(t => t.text)).toEqual(['routed to Sonnet Next (unconfirmed)'])
})

test('another class routed: reported like the selected one, and /routing lists them all', async ($, on) => {
  const w = world()
  const store = {
    ...ANN,
    [`model:${FABLE}`]: { ...routed(ALL[FABLE]!), queue: [{ event: 'routed', ...FACTS, model: FABLE, id: ALL[FABLE], at: 0 }] },
  }
  const models = { ...ALL, [SONNET]: '' }
  const clock = engine(on, OPUS, live(), { w, relayUrl: RELAY, store, models })
  await $.session.start(START)
  await clock.settle()

  expect(w.reports.map(r => r.body.model)).toEqual([FABLE])
  const said = await run($, '')
  // Claude Code puts the mod's name in front, so a list starts below it.
  expect(said.split('\n').slice(0, 5)).toEqual([
    '',
    '',
    'Opus 5.6: standard.',
    `Fable 5.2: routed (${ALL[FABLE]}). Effort at xhigh 25, normally 40.`,
    'Sonnet 5.6: standard.',
  ])
  expect(await label($)).toEqual([{ text: 'not routed to Opus Next', color: '#FF3B30' }])

  models[FABLE] = ''
  await clock.advance(60_000)
  await clock.advance(60_000)
  expect(w.reports.map(r => `${r.body.event} ${r.body.model}`)).toEqual([`routed ${FABLE}`, `standard ${FABLE}`])
})

test('one session looks at the other classes for all; the rest only at their own model', async ($, on) => {
  const seen: string[] = []
  const clock = engine(on, OPUS, live(), { seen, models: ALL, store: { turn: -10_000 } })
  await $.session.start(START)
  await clock.settle()
  expect(seen).toHaveLength(1) // another session did it 10 seconds ago

  await clock.advance(60_000)
  expect(seen).toHaveLength(4)
  expect(seen.slice(1).filter(s => !s.includes('/'))).toEqual([FABLE, SONNET])
})

test('the list of models cannot be read: the selected model is followed all the same', async ($, on) => {
  const w = world()
  const clock = engine(on, OPUS, live(A), { w })
  await $.session.start(START)
  await clock.settle()

  expect(w.asked).toEqual([OPUS, OPUS])
})

test('Haiku selected: its row works, and the others are still followed', async ($, on) => {
  const seen: string[] = []
  const clock = engine(on, HAIKU, live(), { seen, models: ALL })
  await $.session.start(START)
  await clock.settle()

  expect(seen.filter(s => !s.includes('/'))).toEqual([OPUS, FABLE, SONNET])
  expect((await label($)).map(t => t.text)).toEqual(['not routed to Haiku Next'])
})

// ---- connecting a Discord account

const SETUP = {
  plugin: 'routing-status',
  component: 'Pane',
  requestId: 'routing-setup',
  props: {
    title: 'Connect your Discord',
    isFocused: true,
    bodyColumns: 80,
    placement: 'inline',
    scroll: { offset: 0, bodyRows: 11 },
    view: {},
  },
} as const

for (const surface of ['terminal', 'desktop'] as const) {
  test(`/routing setup shows the link and code, waits, and says when it is done (${surface})`, async ($, on) => {
    const w = world()
    const clock = engine(on, M, live(), { w, relayUrl: RELAY })
    await $.session.start(START)
    const said = await run($, 'setup')
    expect(said).toContain(`${RELAY}/connect/link1`)
    expect(said).toContain('4821')
    expect(said).toContain('https://discord.gg/devmode')

    const ui = await $.ui.mount({ ...SETUP, surface })
    expect((await ui.find({ type: 'Text', text: /4821/ })) !== undefined).toBe(true)
    const links = (await ui.findAll({ type: 'Link' })).map(l => l.props.href)
    expect(links).toEqual(['https://discord.gg/devmode', `${RELAY}/connect/link1`])
    await ui.unmount()

    await clock.advance(9_000)
    expect(w.closed).toEqual([])
    w.state = 'connected'
    await clock.advance(3_000)
    expect(w.logs.at(-1)).toContain('Connected as @ann')
    const offer = await $.ui.mount({ ...SETUP, surface })
    expect((await offer.find({ type: 'Text', text: /also use Claude Code on the web/ })) !== undefined).toBe(true)
    await offer.press({ key: 'done' })
    await offer.unmount()
    expect(w.closed).toEqual(['routing-setup'])
    expect(w.webKeys).toBe(0) // none is made for someone who doesn't want one
    expect(await run($, '')).toContain('Discord: connected as @ann.')
    expect(await run($, 'setup')).toContain('connected as @ann')
    expect(w.links).toBe(1) // no second link for someone already connected
  })
}

test('/routing setup: Skip ends the waiting, even if the sign-in is finished later', async ($, on) => {
  const w = world()
  const clock = engine(on, M, live(), { w, relayUrl: RELAY })
  await $.session.start(START)
  await run($, 'setup')
  const ui = await $.ui.mount({ ...SETUP, surface: 'terminal' })
  await ui.press({ key: 'skip' })
  await ui.unmount()
  expect(w.closed).toEqual(['routing-setup'])
  expect(w.logs.at(-1)).toContain('Skipped')

  w.state = 'connected'
  await clock.advance(30_000)
  expect(await run($, '')).toContain('Discord: not connected')
})

test('/routing setup: an expired link says so', async ($, on) => {
  const w = world({ state: 'expired' })
  const clock = engine(on, M, live(), { w, relayUrl: RELAY })
  await $.session.start(START)
  await run($, 'setup')
  await clock.advance(3_000)

  expect(w.logs.at(-1)).toContain('has expired')
})

/** What the pane shows, and a way to act on it. */
const pane = async ($: Engine, surface: 'terminal' | 'desktop' = 'terminal') => {
  const ui = await $.ui.mount({ ...SETUP, surface })

  return { ui, says: async (text: RegExp) => (await ui.find({ type: 'Text', text })) !== undefined }
}

test('after signing in, one press gets the web key: copied, and where it goes', async ($, on) => {
  const w = world()
  const clock = engine(on, M, live(), { w, relayUrl: RELAY })
  await $.session.start(START)
  await run($, 'setup')
  w.state = 'connected'
  await clock.advance(3_000)

  const { ui, says } = await pane($)
  await ui.press({ key: 'web' })
  expect(w.webKeys).toBe(1)
  expect(await says(/, below the Chatbox click "Cloud" > Edit environment:$/)).toBe(true)
  expect(await says(/Environment variables: paste the key/)).toBe(true)
  expect(await says(/allow relay\.example/)).toBe(true)
  expect(await says(/Key copied/)).toBe(false)
  await ui.press({ key: 'copy-key' })
  expect(w.copied).toEqual(['ROUTING_STATUS_KEY=ann:web-1'])
  expect(await says(/Key copied/)).toBe(true)
  await ui.unmount()
})

test('/routing web gives a key of its own, and the same one again while it works', async ($, on) => {
  const w = world()
  engine(on, M, live(), { w, relayUrl: RELAY, store: { ...ANN, checkedIn: 0 } })
  await $.session.start(START)

  const key = async () => {
    const said = await run($, 'web')
    expect(said).toContain('ready in the pane')
    expect(said.includes('web-')).toBe(false) // never in the conversation
    const { ui } = await pane($)
    await ui.press({ key: 'copy-key' })
    await ui.unmount()

    return w.copied.at(-1)
  }
  expect(await key()).toBe('ROUTING_STATUS_KEY=ann:web-1')
  expect(await key()).toBe('ROUTING_STATUS_KEY=ann:web-1')
  w.keyWorks = false // it was deleted, by /routing disconnect all on another computer
  expect(await key()).toBe('ROUTING_STATUS_KEY=ann:web-2')
})

test('/routing web without a sign-in starts the setup, and without a pane says so', async ($, on) => {
  const w = world()
  engine(on, M, live(), { w, relayUrl: RELAY })
  await $.session.start(START)
  expect(await run($, 'web')).toContain(`${RELAY}/connect/link1`)
})

test('/routing web where no pane can open makes no key', async ($, on) => {
  const w = world()
  engine(on, M, live(), { w, relayUrl: RELAY, hasPanes: false, store: ANN })
  await $.session.start(START)
  expect(await run($, 'web')).toContain('none can open here')
  expect(w.webKeys).toBe(0)
})

test('/routing web on the web shows the key that is in use', async ($, on) => {
  const w = world()
  engine(on, M, live(), { ...THERE, w, env: KEYED })
  await $.session.start(START)
  await run($, 'web')
  const { ui } = await pane($, 'desktop')
  await ui.press({ key: 'copy-key' })
  await ui.unmount()
  expect(w.copied).toEqual([KEY])
  expect(w.webKeys).toBe(0)
})

test('/routing disconnect asks when there are other places, and does what was chosen', async ($, on) => {
  const w = world({ others: 2 })
  engine(on, M, live(), { w, relayUrl: RELAY, store: ANN })
  await $.session.start(START)

  const said = await run($, 'disconnect')
  expect(said).toContain('2 other places')
  expect(said).toContain('/routing disconnect all')
  expect(w.gone).toEqual([])
  expect(await run($, 'disconnect here')).toContain('Other places stay connected')
  expect(w.gone).toEqual(['ann-token'])
})

test('/routing disconnect all leaves everywhere', async ($, on) => {
  const w = world({ others: 2 })
  engine(on, M, live(), { w, relayUrl: RELAY, store: ANN })
  await $.session.start(START)

  expect(await run($, 'disconnect all')).toContain('deleted your Discord ID')
  expect(w.gone).toEqual(['ann-token everywhere'])
  expect(await run($, '')).toContain('Discord: not connected')
})

test('/routing disconnect tells the relay and forgets the account', async ($, on) => {
  const w = world()
  engine(on, M, live(), { w, relayUrl: RELAY, store: ANN })
  await $.session.start(START)

  expect(await run($, 'disconnect')).toContain('Disconnected @ann')
  expect(w.gone).toEqual(['ann-token'])
  expect(await run($, 'disconnect')).toContain('No Discord is connected')
})

test('removing the mod or turning it off signs out; any other end of a session does not', async ($, on) => {
  const w = world()
  engine(on, M, live(), { w, relayUrl: RELAY, store: { ...ANN, checkedIn: 0 } })
  await $.session.start(START)

  for (const reason of ['clear', 'prompt_input_exit', 'other']) {
    await $.session.end({ reason } as never)
  }
  expect(w.gone).toEqual([])

  await $.session.end({ reason: 'unload' } as never)
  expect(w.gone).toEqual(['ann-token'])
  expect(await run($, '')).toContain('Discord: not connected')
})

test('removing the mod without a sign-in asks nothing of the relay', async ($, on) => {
  const w = world()
  engine(on, M, live(), { w, relayUrl: RELAY })
  await $.session.start(START)
  await $.session.end({ reason: 'unload' } as never)

  expect(w.gone).toEqual([])
})

/** A store that checked in half an hour ago. */
const LATELY = { checkedIn: -1_800_000 }

test('someone connected checks in once an hour, whichever session does it', async ($, on) => {
  const w = world()
  const clock = engine(on, M, live(), { w, relayUrl: RELAY, store: { ...ANN, ...LATELY } })
  await $.session.start(START)
  await clock.settle()
  await clock.advance(1_740_000)
  expect(w.present).toEqual([])
  await clock.advance(120_000)
  expect(w.present).toEqual(['ann-token'])
  await clock.advance(3_000_000)
  expect(w.present).toHaveLength(1)
  await clock.advance(1_200_000)
  expect(w.present).toHaveLength(2)
  expect(w.chosen).toEqual([]) // it asks, and chooses nothing
})

test('nobody connected: no check-in', async ($, on) => {
  const w = world()
  const clock = engine(on, M, live(), { w, relayUrl: RELAY })
  await $.session.start(START)
  await clock.settle()
  await clock.advance(600_000)
  expect(w.present).toEqual([])
})

test('the relay out of reach: checked in again an hour later, and nothing is lost', async ($, on) => {
  const w = world({ presence: 0 })
  const clock = engine(on, M, live(), { w, relayUrl: RELAY, store: ANN })
  await $.session.start(START)
  await clock.settle()
  await clock.advance(1_800_000)
  expect(w.present).toHaveLength(1)
  w.presence = 200
  await clock.advance(2_400_000)
  expect(w.present).toHaveLength(2)
  expect(await run($, '')).toContain('connected as @ann')
})

test('away for so long that the relay has forgotten: said once, and not connected any more', async ($, on) => {
  const w = world({ presence: 401 })
  const clock = engine(on, M, live(), { w, relayUrl: RELAY, store: ANN })
  await $.session.start(START)
  await clock.settle()
  await clock.advance(600_000)

  expect(w.present).toHaveLength(1)
  expect(w.logs.filter(l => l.includes('no longer connected'))).toHaveLength(1)
  expect(await run($, '')).toContain('Discord: not connected')
})

test('/routing test is for the owner; the commands of version 1 show what there is now', async ($, on) => {
  const w = world()
  engine(on, M, live(), { w, relayUrl: RELAY })
  await $.session.start(START)

  expect(await run($, 'test')).toContain('Only the owner')
  expect(w.reports).toEqual([])
  for (const old of ['alerts add https://discord.com/api/webhooks/1/x', 'owner Ann', 'alerts']) {
    const said = await run($, old)
    expect(said).toContain('/routing setup')
    expect(said.includes('/routing test')).toBe(false)
  }
})

test('/routing test sends the owner’s test, also by its old name', async ($, on) => {
  const w = world()
  engine(on, M, live(), { w, key: 'k', relayUrl: RELAY })
  await $.session.start(START)

  expect(await run($, 'test')).toBe('Test alert: posted')
  expect(await run($, 'alerts test')).toBe('Test alert: posted')
  expect(w.reports.map(r => r.body.event)).toEqual(['test', 'test'])
})

// ---- Claude Code on the web

const KEY = `ROUTING_STATUS_KEY=ann:${'a'.repeat(64)}`
const WEB = { CLAUDE_CODE_REMOTE: 'true' }
const KEYED = { ...WEB, ROUTING_STATUS_KEY: KEY.slice('ROUTING_STATUS_KEY='.length) }
const THERE = { w: world(), relayUrl: RELAY, surfaces: ['desktop'] }

test('on the web the tokens are asked for as the web does, and the words are pinned', async ($, on) => {
  const seen: string[] = []
  const pins: (string | undefined)[] = []
  const clock = engine(on, OPUS, live(), { ...THERE, w: world(), env: WEB, seen, pins })
  await $.session.start(START)
  await clock.settle()

  expect(seen[0]).toContain(`entrypoint=remote&model=${OPUS}`)
  expect(pins.at(-1)).toBe('not routed')
})

test('on the web without a sign-in nothing is reported', async ($, on) => {
  const w = world()
  const store = { [`model:${M}`]: routed(A) }
  const clock = engine(on, M, live(), { ...THERE, w, env: WEB, store })
  await $.session.start(START)
  await clock.settle()
  await clock.advance(1_200_000)

  expect([w.logs, w.reports]).toEqual([[], []])
})

test('a new web session with the key: connected at once, and reports as the web', async ($, on) => {
  const w = world()
  const clock = engine(on, M, live(A), { ...THERE, w, env: KEYED, store: fresh() })
  await $.session.start(START)
  await clock.settle()

  expect(w.reports).toEqual([{ body: { event: 'routed', ...FACTS, surface: 'web' }, connection: 'a'.repeat(64) }])
  expect(await run($, '')).toContain('Discord: connected as @ann.')
})

test('a new web session carries on: a routing that ended meanwhile is told, one still there is not', async ($, on) => {
  const w = world({ before: { [OPUS]: { id: A, effort: 15, standard: 25 } } })
  const clock = engine(on, OPUS, live(), { ...THERE, w, env: KEYED })
  await $.session.start(START)
  await clock.settle()
  await clock.advance(60_000)
  await clock.advance(60_000)
  expect(w.reports.map(r => r.body)).toEqual([
    { event: 'standard', model: OPUS, id: A, effort: 15, standard: 25, surface: 'web' },
  ])
})

test('in the terminal the relay is not asked where things stood, and a key that is no key is no sign-in', async ($, on) => {
  const w = world({ before: { [OPUS]: { id: A, effort: 15, standard: 25 } } })
  const clock = engine(on, OPUS, live(), { w, relayUrl: RELAY, store: ANN, env: { ROUTING_STATUS_KEY: 'ann:<b>' } })
  await $.session.start(START)
  await clock.settle()
  await clock.advance(120_000)
  expect(w.reports).toEqual([])
  await run($, 'disconnect')
  expect(await run($, '')).toContain('Discord: not connected')
})

test('/routing setup on the web ends with the key: copied, or shown where that is not possible', async ($, on) => {
  const w = world({ canCopy: false })
  const clock = engine(on, M, live(), { ...THERE, w, env: WEB })
  await $.session.start(START)
  await run($, 'setup')
  w.state = 'connected'
  await clock.advance(3_000)
  expect(w.closed).toEqual([])
  expect(w.logs.at(-1)).toContain('for this session')

  const ui = await $.ui.mount({ ...SETUP, surface: 'desktop' })
  const shown = async () => (await ui.find({ type: 'Text', text: /^ROUTING_STATUS_KEY=/ })) !== undefined
  expect(await ui.find({ type: 'Text', text: /^Below the Chatbox click "Cloud" > Edit environment:$/ })).toBeDefined()
  expect(await shown()).toBe(false)
  await ui.press({ key: 'copy-key' })
  expect(w.copied).toEqual(['ROUTING_STATUS_KEY=ann:token-1'])
  expect(await shown()).toBe(true)
  await ui.press({ key: 'done' })
  expect(w.closed).toEqual(['routing-setup'])
  await ui.unmount()
  // The key is a secret: never in the conversation.
  expect(w.logs.some(l => l.includes('token-1'))).toBe(false)
})

test('a key that was given up is not used again, though it is still in the settings', async ($, on) => {
  const w = world()
  const clock = engine(on, M, live(), { ...THERE, w, env: KEYED })
  await $.session.start(START)
  await clock.settle()
  expect(await run($, 'disconnect')).toContain('take ROUTING_STATUS_KEY out')
  expect(w.gone).toEqual(['a'.repeat(64)])
  expect(await run($, '')).toContain('Discord: not connected')
})

// ---- the web, watched from the terminal

const B = 'bbbbbbbbbbbbbbbb'
const KNOWN = { id: A, effort: 15, standard: 25 }
const NO_IDS = { [OPUS]: '', [FABLE]: '', [SONNET]: '' }
const HOME = { relayUrl: RELAY, store: { ...ANN, ...LATELY }, models: NO_IDS }
const hints = (w: World) => w.logs.filter(l => l.includes('Claude Code Web has a new routing ID'))

test('a new ID on the web that cannot be proven from here: said once, and no alert', async ($, on) => {
  const w = world({ web: { [OPUS]: B } })
  const clock = engine(on, OPUS, live(), { ...HOME, store: { ...HOME.store }, w })
  await $.session.start(START)
  await clock.settle()
  expect(w.webLooks).toBe(3)
  await clock.advance(7_200_000)

  expect(hints(w)).toEqual(['Claude Code Web has a new routing ID for Opus 5.6. Open a web session to see whether it is real.'])
  expect(w.reports).toEqual([])
  const said = await run($, '')
  expect(said).toContain(`Claude Code Web\nOpus 5.6: unconfirmed. Has routing ID ${B}, open a web session to check it.`)
  // The row is about the terminal.
  expect((await label($)).map(t => t.text)).toEqual(['not routed to Opus Next'])
})

test('an ID that a web session has confirmed is neither tested nor told, until it is gone', async ($, on) => {
  const w = world({ web: { [OPUS]: A }, before: { [OPUS]: KNOWN } })
  const clock = engine(on, OPUS, live(), { ...HOME, store: { ...HOME.store }, w })
  await $.session.start(START)
  await clock.settle()
  expect([w.asked, w.reports, hints(w)]).toEqual([[], [], []])
  expect(await run($, '')).toContain(`Claude Code Web\nOpus 5.6: routed (${A}). Effort at xhigh 15, normally 25.`)

  w.web = {}
  await clock.advance(60_000)
  expect(w.reports).toEqual([])
  await clock.advance(60_000)
  expect(w.reports).toEqual([{ body: { event: 'standard', model: OPUS, ...KNOWN, surface: 'web' }, connection: 'ann-token' }])
  await clock.advance(600_000)
  expect(w.reports).toHaveLength(1)
})

test('confirmed by a web session only after it was seen here: its end is told all the same', async ($, on) => {
  const w = world({ web: { [OPUS]: A } })
  const clock = engine(on, OPUS, live(), { ...HOME, store: { ...HOME.store }, w })
  await $.session.start(START)
  await clock.settle()
  w.before = { [OPUS]: KNOWN }
  w.web = {}
  await clock.advance(60_000)
  await clock.advance(60_000)
  expect(w.reports.map(r => r.body.event)).toEqual(['standard'])
})

test('an ID on the web that was never confirmed goes without a word, and so does a routing never seen here', async ($, on) => {
  const w = world({ web: { [OPUS]: B }, before: { [OPUS]: KNOWN, [FABLE]: KNOWN } })
  const clock = engine(on, OPUS, live(), { ...HOME, store: { ...HOME.store }, w })
  await $.session.start(START)
  await clock.settle()
  w.web = {}
  await clock.advance(600_000)
  expect(w.reports).toEqual([])
})

test('the relay out of reach: nothing is decided about the web until it is back', async ($, on) => {
  const w = world({ web: { [OPUS]: A }, before: null })
  const clock = engine(on, OPUS, live(), { ...HOME, store: { ...HOME.store }, w })
  await $.session.start(START)
  await clock.settle()
  await clock.advance(60_000)
  expect([w.asked, hints(w)]).toEqual([[], []])
  expect(await run($, '')).toContain('Not known, the relay could not be reached.')
  w.before = { [OPUS]: KNOWN }
  await clock.advance(60_000)
  w.web = {}
  w.before = null
  await clock.advance(180_000)
  expect(w.reports).toEqual([])
  w.before = { [OPUS]: KNOWN }
  await clock.advance(60_000)
  expect(w.reports.map(r => r.body.event)).toEqual(['standard'])
})

test('no routing ID on the web: all standard, and only said while it was seen lately', async ($, on) => {
  const w = world()
  const store: Record<string, unknown> = { ...HOME.store }
  const clock = engine(on, OPUS, live(), { ...HOME, store, w })
  await $.session.start(START)
  expect(await run($, '')).toContain('Claude Code Web\nNo routing reported.')
  await clock.settle()
  expect(await run($, '')).toContain('Claude Code Web\nAll models: standard.')
  w.web = null
  await clock.advance(660_000)
  expect(await run($, '')).toContain('Claude Code Web\nNo routing reported.')
})

test('every model is seen each minute, here and on the web, whichever is selected', async ($, on) => {
  const w = world()
  const seen: string[] = []
  const clock = engine(on, HAIKU, live(), { ...HOME, store: { ...HOME.store }, w, seen })
  await $.session.start(START)
  await clock.settle()
  for (let i = 0; i < 2; i++) {
    expect([seen.filter(s => !s.includes('/')), w.webLooks]).toEqual([[OPUS, FABLE, SONNET], 3])
    seen.length = 0
    w.webLooks = 0
    await clock.advance(60_000)
  }
})

test('nobody signed in, or on the web itself: no look at the web', async ($, on) => {
  const w = world({ web: { [OPUS]: B } })
  const clock = engine(on, OPUS, live(), { w, relayUrl: RELAY, models: NO_IDS })
  await $.session.start(START)
  await clock.settle()
  expect(w.webLooks).toBe(0)
  expect(await run($, '')).not.toContain('Claude Code Web')
})

// ---- one computer does the checks for all

test('signing in here asks at once whether this is the first computer', async ($, on) => {
  const w = world({ watch: 'here' })
  const clock = engine(on, OPUS, live(), { w, relayUrl: RELAY, store: { ...LATELY }, models: NO_IDS })
  await $.session.start(START)
  await run($, 'setup')
  w.state = 'connected'
  await clock.advance(63_000)
  expect(w.present).toEqual(['token-1'])
  expect(await run($, '')).toContain('This computer runs the checks for both Claude Code Web and CLI.')
  expect(w.webLooks).toBeGreaterThan(0)
})

test('another computer does the checks: only the model in use is looked at, and it is still reported', async ($, on) => {
  const w = world({ web: { [OPUS]: B }, watch: 'elsewhere' })
  const seen: string[] = []
  const store = { ...ANN, [`model:${OPUS}`]: { ...routed(A), queue: [{ event: 'routed', ...FACTS, model: OPUS, at: 0 }] } }
  const clock = engine(on, OPUS, live(A), { w, relayUrl: RELAY, store, models: ALL, seen })
  await $.session.start(START)
  await clock.settle()
  await clock.advance(300_000)
  expect([w.webLooks, seen.filter(s => !s.includes('/'))]).toEqual([0, []])
  expect(w.reports.map(r => r.body.model)).toEqual([OPUS])
  const said = await run($, '')
  expect(said).toContain('Claude Code Web\nNo routing reported.')
  expect(said).toContain('Another computer runs the checks. This one only checks the model in use here.')
  expect(said).not.toContain('Fable')

  // That one falls silent: heard at the next hourly check-in.
  w.watch = 'away'
  await clock.advance(3_600_000)
  expect(w.webLooks).toBeGreaterThan(0)
  expect(seen).toContain(FABLE)
  w.watch = 'elsewhere'
  await clock.advance(3_600_000)
  const looks = w.webLooks
  await clock.advance(600_000)
  expect(w.webLooks).toBe(looks)
})

test('/routing watch chooses this computer, or all of them', async ($, on) => {
  const w = world({ watch: 'elsewhere' })
  const clock = engine(on, OPUS, live(), { ...HOME, store: { ...ANN }, w })
  await $.session.start(START)
  await clock.settle()
  expect(await run($, 'watch')).toContain('Another computer runs the checks.')
  w.watch = 'here'
  expect(await run($, 'watch here')).toContain('This computer runs the checks for both Claude Code Web and CLI.')
  expect(w.chosen).toEqual(['watch=here'])
  expect(await run($, 'watch')).toContain('This computer runs the checks for both Claude Code Web and CLI.')
  await clock.advance(7_500_000)
  expect(w.present).toHaveLength(4)

  w.watch = 'all'
  expect(await run($, 'watch all')).toContain('Each of your computers runs its own checks.')
  expect(w.chosen).toEqual(['watch=here', 'watch=all'])
  w.presence = 0
  expect(await run($, 'watch here')).toContain('could not be reached')
  expect(await run($, 'watch')).toContain('Each of your computers')
})

test('signed out while another computer does the checks: this one is on its own again', async ($, on) => {
  const w = world({ watch: 'elsewhere' })
  const seen: string[] = []
  const clock = engine(on, OPUS, live(), { w, relayUrl: RELAY, store: { ...ANN }, models: ALL, seen })
  expect(await run($, 'watch')).toContain('Each of your computers runs its own checks.') // not heard yet
  await $.session.start(START)
  await clock.settle()
  expect(seen).not.toContain(FABLE)
  await run($, 'disconnect')
  await clock.advance(60_000)
  expect(seen).toContain(FABLE)
  expect(await run($, 'watch here')).toBe('Your computers know of each other through your Discord sign-in. Run /routing setup first.')
})

test('/routing watch on the web sends the person to their computer', async ($, on) => {
  const w = world()
  const clock = engine(on, OPUS, live(), { ...THERE, w, env: KEYED })
  await $.session.start(START)
  await clock.settle()
  expect(await run($, 'watch here')).toContain('Run this on the computer')
  expect(w.chosen).toEqual([])
})

test('/routing stats tells the owner how many people there are, and nobody else', async ($, on) => {
  const w = world()
  const clock = engine(on, OPUS, live(), { ...HOME, store: { ...HOME.store }, w, key: 'k' })
  await $.session.start(START)
  await clock.settle()
  expect(await run($, 'stats')).toBe(
    '\n\nPeople signed in: 1042\nComputers: 1200 · Web keys: 1\nHeard from in the last 24 hours: 37 people',
  )
  expect(await run($, '')).toContain('/routing stats')
  w.relay = { status: 503, body: {} }
  expect(await run($, 'stats')).toContain('could not be reached')
})

test('/routing stats with a wrong key says so, and without one is not for that person', async ($, on) => {
  const w = world()
  const clock = engine(on, OPUS, live(), { ...HOME, store: { ...HOME.store }, w, key: 'old' })
  await $.session.start(START)
  await clock.settle()
  expect(await run($, 'stats')).toContain('owner key')
})

test('/routing stats is not offered to anyone else', async ($, on) => {
  const w = world()
  const clock = engine(on, OPUS, live(), { ...HOME, store: { ...HOME.store }, w })
  await $.session.start(START)
  await clock.settle()
  expect(await run($, 'stats')).toContain('Only the owner')
  expect(await run($, '')).not.toContain('/routing stats')
})

// ---- profiles: one Discord, several Claude accounts

test('/routing profile names the Claude account of this computer, and of its web key', async ($, on) => {
  const w = world({ watch: 'here' })
  const clock = engine(on, OPUS, live(), { ...HOME, store: { ...ANN, webKey: 'web-1' }, w })
  await $.session.start(START)
  await clock.settle()
  expect(await run($, 'profile')).toContain('No profile name yet.')
  expect(await run($, 'profile Main')).toContain('This Claude account is now "main"')
  expect(w.chosen).toEqual(['watch=auto&profile=main'])
  expect(w.webNames).toEqual(['main'])
  expect(await run($, 'profile')).toContain('Profile: main.')
  expect(await run($, '')).toContain('Discord: connected as @ann (main).')

  expect(await run($, 'profile off')).toContain('no profile name any more')
  expect(await run($, '')).toContain('Discord: connected as @ann.')
  expect(w.webNames).toEqual(['main', ''])
})

test('/routing profile takes short, plain names, and says when it was not saved', async ($, on) => {
  const w = world()
  const clock = engine(on, OPUS, live(), { ...HOME, store: { ...HOME.store }, w })
  await $.session.start(START)
  await clock.settle()
  for (const bad of ['toolong', 'a b', '<@1>', 'é']) {
    expect(await run($, `profile ${bad}`)).toContain('1 to 6')
  }
  expect(w.chosen).toEqual([])
  w.presence = 0
  expect(await run($, 'profile main')).toContain('could not be reached')
  expect(await run($, 'profile')).toContain('No profile name yet.')
})

test('/routing profile without a sign-in asks for one', async ($, on) => {
  const w = world()
  const clock = engine(on, OPUS, live(), { w, relayUrl: RELAY })
  await $.session.start(START)
  await clock.settle()
  expect(await run($, 'profile main')).toContain('Run /routing setup first')
})

test('on the web the name belongs to the key: a new session hears it, and can change it', async ($, on) => {
  const w = world({ profile: 'alt' })
  const clock = engine(on, OPUS, live(), { ...THERE, w, env: KEYED })
  await $.session.start(START)
  await clock.settle()
  expect(await run($, '')).toContain('Discord: connected as @ann (alt).')
  expect(await run($, 'profile main')).toContain('This Claude account is now "main"')
  expect(w.chosen).toEqual(['place=web&profile=main'])
})

test('signed out: the name goes with the sign-in', async ($, on) => {
  const w = world({ profile: 'main' })
  const clock = engine(on, OPUS, live(), { ...HOME, store: { ...ANN }, w })
  await $.session.start(START)
  await clock.settle()
  expect(await run($, '')).toContain('@ann (main)')
  await run($, 'disconnect')
  await run($, 'setup')
  w.state = 'connected'
  w.profile = undefined
  await clock.advance(3_000)
  expect(await run($, '')).toContain('Discord: connected as @ann.')
})
