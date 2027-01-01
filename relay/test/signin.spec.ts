import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'

import { call, EYES, KEY, REPORT, ROLE, start } from './relay.ts'
import type { World } from './relay.ts'

const GATHER = 1500
/** 30 days, in here. Longer than any other test needs a sign-in. */
const KEEP = 9000
/** Two hours, in here. */
const AWAY = 1200
let w: World
let ip = 0
/** Each caller has an address of their own. */
const from = () => ({ 'cf-connecting-ip': `10.0.0.${++ip}` })

before(async () => {
  w = await start({ GATHER_MS: String(GATHER), KEEP_MS: String(KEEP), SWEEP_MS: '400', AWAY_MS: String(AWAY) })
}, { timeout: 40_000 })
after(() => w.stop())

const open = async () => (await call(w, 'POST', '/v1/connect', from())).body as { url: string; code: string; token: string }
const stateOf = async (token: string) => (await call(w, 'GET', '/v1/connect', { ...from(), 'x-connection': token })).body

/** Goes through the pages as a browser does. */
async function signIn(link: { url: string; code: string }, person: { id: string; username: string; global_name?: string }) {
  const path = new URL(link.url).pathname
  const page = await call(w, 'GET', path, from())
  assert.equal(page.status, 200)
  assert.ok(page.text.includes(`>${link.code}<`))
  const cookie = page.headers.get('set-cookie')!
  assert.match(cookie, /HttpOnly; Secure; SameSite=Lax/)
  const next = new URL(/class="button" href="([^"]+)"/.exec(page.text)![1]!.replaceAll('&#38;', '&'))
  assert.equal(next.origin + next.pathname, 'https://discord.com/oauth2/authorize')
  assert.deepEqual(
    ['client_id', 'scope', 'redirect_uri'].map(k => next.searchParams.get(k)),
    ['42', 'identify', `${w.base}/connect/callback`],
  )
  const code = `code-${person.id}-${Math.random()}`
  w.people[code] = person
  const state = next.searchParams.get('state')!
  return call(w, 'GET', `/connect/callback?code=${code}&state=${state}`, { ...from(), cookie: cookie.split(';')[0]! })
}

const connect = async (id: string, username: string, global_name?: string) => {
  const link = await open()
  assert.equal((await signIn(link, { id, username, ...(global_name !== undefined && { global_name }) })).status, 200)
  return link.token
}
const report = (token: string | undefined, over: object = {}, key?: string) =>
  call(w, 'POST', '/v1/report', {
    ...from(),
    ...(token !== undefined && { 'x-connection': token }),
    ...(key !== undefined && { authorization: `Bearer ${key}` }),
  }, { ...REPORT, ...over })
const wait = (ms: number) => new Promise(done => setTimeout(done, ms))

/** The text above each message, which always ends with the emoji. */
const said = () =>
  w.posts.map(p => {
    assert.ok(p.content.endsWith(` ${EYES}`), p.content)
    return p.content.slice(0, -EYES.length - 1)
  })

const ANN = '111111111111111111'
const BEN = '222222222222222222'
const CAT = '333333333333333333'
const OWNER = '999999999999999999'

// First, while nobody else is signed in.
test('the owner can ask how many there are, and nobody else can', async () => {
  assert.deepEqual((await stats(KEY)).body, { people: 0, computers: 0, webKeys: 0, lately: 0 })
  const [one, two, there] = [await connect(ANN, 'ann'), await connect(ANN, 'ann'), await connect(BEN, 'ben')]
  await webKey(one)
  // Signed in from a web session: known as one once it says so.
  assert.deepEqual((await call(w, 'PUT', '/v1/connect?place=web', { ...from(), 'x-connection': there })).body, {})
  assert.deepEqual((await stats(KEY)).body, { people: 2, computers: 2, webKeys: 2, lately: 2 })
  assert.equal(await watch(there, 'here'), undefined) // and it is none for the checks
  assert.deepEqual([(await stats()).status, (await stats('wrong')).status, (await stats(KEY, 'POST')).status], [401, 401, 405])
  for (const token of [two, there]) await leave(token, true)
  assert.deepEqual((await stats(KEY)).body, { people: 0, computers: 0, webKeys: 0, lately: 0 })
  w.revoked.length = 0
})

test('signing in: the terminal waits, the browser goes through Discord, both learn the name', async () => {
  const link = await open()
  assert.match(link.url, /\/connect\/[a-z2-7]{10}$/)
  assert.match(link.code, /^\d{4}$/)
  assert.deepEqual(await stateOf(link.token), { state: 'pending' })
  const done = await signIn(link, { id: ANN, username: 'ann.b' })
  assert.ok(done.text.includes('@ann.b'))
  assert.ok(done.text.includes('https://discord.gg/devmode'))
  assert.deepEqual(await stateOf(link.token), { state: 'connected', name: 'ann.b', others: 0 })
  assert.equal(w.revoked.length, 1) // Discord's token was given back
  assert.equal((await call(w, 'GET', new URL(link.url).pathname, from())).status, 410) // and the link is used up
})

test('a browser that never saw the code cannot finish somebody else’s sign-in', async () => {
  const link = await open()
  const state = link.url.split('/').at(-1)!
  w.people['stolen'] = { id: BEN, username: 'ben' }
  const other = (await open()).url.split('/').at(-1)!
  for (const cookie of [undefined, `connect=${other}`, 'connect=']) {
    const res = await call(w, 'GET', `/connect/callback?code=stolen&state=${state}`, { ...from(), ...(cookie && { cookie }) })
    assert.equal(res.status, 410)
  }
  assert.deepEqual(await stateOf(link.token), { state: 'pending' })
})

test('declined, a code Discord does not know, and odd links end politely and connect nobody', async () => {
  const link = await open()
  const id = link.url.split('/').at(-1)!
  const cookie = `connect=${id}`
  const declined = await call(w, 'GET', `/connect/callback?error=access_denied&state=${id}`, { ...from(), cookie })
  assert.ok(declined.text.includes('Nothing was saved'))
  assert.equal((await call(w, 'GET', `/connect/callback?code=made-up&state=${id}`, { ...from(), cookie })).status, 502)
  assert.equal((await call(w, 'GET', '/connect/aaaaaaaaaa', from())).status, 410)
  assert.equal((await call(w, 'GET', '/connect/%3Cscript%3E', from())).status, 404)
  assert.deepEqual(await stateOf(link.token), { state: 'pending' })
  assert.deepEqual(await stateOf('f'.repeat(64)), { state: 'expired' })
})

test('a name cannot carry markup into the page', async () => {
  const done = await signIn(await open(), { id: CAT, username: '<img src=x>' })
  assert.equal(done.text.includes('<img'), false)
  assert.match(done.headers.get('content-security-policy')!, /default-src 'none'/)
})

test('people with the same news: the first is told at once, the others share the next message', async () => {
  const [ann, ben, cat] = [await connect(ANN, 'ann'), await connect(BEN, 'ben'), await connect(CAT, 'cat')]
  w.posts.length = 0
  for (const token of [ann, ben, cat]) assert.equal((await report(token)).body.posted, true)
  assert.deepEqual(said(), [`<@${ANN}>`])
  assert.deepEqual(w.posts[0].allowed_mentions, { parse: [], roles: [], users: [ANN] })
  await wait(GATHER + 700)
  assert.deepEqual(said(), [`<@${ANN}>`, `<@${BEN}> <@${CAT}>`])

  // De-routed is other news, and is told at once again.
  assert.equal((await report(ann, { event: 'standard' })).body.posted, true)
  assert.equal(said().at(-1), `<@${ANN}>`)
  assert.equal('footer' in w.posts.at(-1).embeds[0], false)
})

test('Discord down while people are gathered: they are told when it is back', async () => {
  const [ann, ben] = [await connect(ANN, 'ann'), await connect(BEN, 'ben')]
  const news = { id: 'cccccccccccccccc' }
  w.posts.length = 0
  await report(ann, news)
  await report(ben, news)
  w.answer = 500
  await wait(GATHER + 500)
  assert.equal(w.posts.length, 1)
  w.answer = 200
  await wait(GATHER + 700)
  assert.deepEqual(said(), [`<@${ANN}>`, `<@${BEN}>`])
})

test('the owner: the role first, then them; when de-routed only them', async () => {
  const token = await connect(OWNER, 'legit')
  w.posts.length = 0
  await report(token, {}, KEY)
  await report(token, { event: 'standard' }, KEY)
  assert.deepEqual(said(), [`<@&${ROLE}> <@${OWNER}>`, `<@${OWNER}>`])
  assert.deepEqual(w.posts[0].allowed_mentions, { parse: [], roles: [ROLE], users: [OWNER] })

  // A test, twice in a row: like the routed one, but the role is not notified.
  for (let i = 0; i < 2; i++) assert.equal((await report(token, { event: 'test' }, KEY)).body.posted, true)
  assert.equal(w.posts.length, 4)
  assert.equal(said()[3], `<@&${ROLE}> <@${OWNER}>`)
  assert.deepEqual(w.posts[3].allowed_mentions, { parse: [], roles: [], users: [OWNER] })
})

const stats = async (key?: string, method = 'GET') =>
  call(w, method, '/v1/stats', { ...from(), ...(key !== undefined && { authorization: `Bearer ${key}` }) })

const memory = async (token: string) => (await call(w, 'GET', '/v1/state', { ...from(), 'x-connection': token })).body

test('on the web: alerts say so, and a new session can ask where things stood', async () => {
  const token = await connect(CAT, 'cat')
  assert.deepEqual(await memory(token), { routed: {} })
  w.posts.length = 0
  const there = { surface: 'web', id: 'abababababababab' }
  assert.equal((await report(token, there)).body.posted, true)
  assert.match(w.posts[0].embeds[0].image.url, /\/web\/routed\/opus-5-5\//)
  assert.deepEqual(await memory(token), { routed: { 'claude-opus-5-5': { id: 'abababababababab', effort: 25, standard: 40 } } })
  assert.equal((await report(token, there)).body.reason, 'repeat')
  assert.equal((await call(w, 'GET', '/v1/state', { ...from(), 'x-connection': 'f'.repeat(64) })).status, 401)
  assert.equal((await call(w, 'GET', '/v1/state', from())).status, 400)
})

test('the owner is known by their Discord where the key is not, once the two came together', async () => {
  const other = await connect(OWNER, 'legit')
  const there = { surface: 'web', model: 'claude-fable-5-2', id: 'cdcdcdcdcdcdcdcd' }
  await report(await connect(OWNER, 'legit'), { event: 'standard' }, KEY)
  w.posts.length = 0
  assert.equal((await report(other, there)).body.reason, 'owner')
  assert.equal(said()[0], `<@${OWNER}>`) // the role was pinged a moment ago, for another class
  assert.deepEqual((await memory(other)).routed['claude-fable-5-2'], { id: 'cdcdcdcdcdcdcdcd', effort: 25, standard: 40 })
  // Someone else with the same news stays someone else.
  const cat = await connect(CAT, 'cat')
  assert.equal((await report(cat, { ...there, id: 'efefefefefefefef' })).body.reason, 'signed-in')
  assert.equal(said().at(-1), `<@${CAT}>`)
})

const webKey = async (token: string) => call(w, 'POST', '/v1/connect/web', { ...from(), 'x-connection': token })
const checksIn = async (token: string) => (await call(w, 'PUT', '/v1/connect', { ...from(), 'x-connection': token })).status === 200
const leave = (token: string, all = false) => call(w, 'DELETE', `/v1/connect${all ? '?all=1' : ''}`, { ...from(), 'x-connection': token })

test('a key for the web: the same person, without another sign-in, and a life of its own', async () => {
  const here = await connect(CAT, 'cat')
  const { status, body } = await webKey(here)
  assert.equal(status, 200)
  assert.match(body.token, /^[0-9a-f]{64}$/)
  assert.notEqual(body.token, here)
  await report(body.token, { surface: 'web', id: 'acacacacacacacac' })
  assert.equal(said().at(-1), `<@${CAT}>`)
  await leave(here)
  assert.deepEqual([await checksIn(here), await checksIn(body.token)], [false, true])
  // A key cannot be had without a sign-in.
  assert.equal((await webKey(here)).status, 401)
  assert.equal((await call(w, 'POST', '/v1/connect/web', from())).status, 400)
})

test('leaving everywhere: all of a person’s devices, and nobody else’s', async () => {
  const [one, two, ben] = [await connect(CAT, 'cat'), await connect(CAT, 'cat'), await connect(BEN, 'ben')]
  const web = (await webKey(one)).body.token
  assert.ok((await stateOf(one)).others >= 2)
  assert.equal((await leave(two, true)).status, 200)
  assert.deepEqual([await checksIn(one), await checksIn(two), await checksIn(web), await checksIn(ben)], [false, false, false, true])
  assert.equal((await stateOf(ben)).others >= 0, true)
})

test('asking for web keys again and again leaves the newest five', async () => {
  const here = await connect(CAT, 'cat')
  const keys: string[] = []
  for (let i = 0; i < 7; i++) keys.push((await webKey(here)).body.token)
  const alive = await Promise.all(keys.map(checksIn))
  assert.deepEqual(alive, [false, false, true, true, true, true, true])
  assert.equal(await checksIn(here), true)
  await leave(here, true)
})

/** Checks in as a computer does, perhaps with a choice of who does the checks; says what it is told. */
const watch = async (token: string, choice = 'auto') =>
  (await call(w, 'PUT', `/v1/connect?watch=${choice}`, { ...from(), 'x-connection': token })).body.watch

test('the first computer does the checks for the others, and takes them back after being silent', async () => {
  const [one, two, ben] = [await connect(CAT, 'cat'), await connect(CAT, 'cat'), await connect(BEN, 'ben')]
  const web = (await webKey(one)).body.token
  // Neither the web nor a mod from before there was a choice can be the one.
  assert.equal(await watch(web), undefined)
  assert.deepEqual((await call(w, 'PUT', '/v1/connect', { ...from(), 'x-connection': two })).body, {})
  assert.deepEqual([await watch(one), await watch(two), await watch(ben)], ['here', 'elsewhere', 'here'])
  await wait(AWAY * 1.5)
  assert.equal(await watch(two), 'away')
  assert.deepEqual([await watch(one), await watch(two)], ['here', 'elsewhere'])
  // Gone for good: the next one to ask is the one.
  await leave(one)
  assert.equal(await watch(two), 'here')
  await leave(two, true)
  await leave(ben)
})

test('another computer can be chosen, or all of them', async () => {
  const [one, two] = [await connect(CAT, 'cat'), await connect(CAT, 'cat')]
  assert.equal(await watch(one), 'here')
  assert.deepEqual([await watch(two, 'here'), await watch(one)], ['here', 'elsewhere'])
  assert.deepEqual([await watch(one, 'all'), await watch(one), await watch(two)], ['all', 'all', 'all'])
  await leave(two)
  assert.equal(await watch(one), 'all')
  // Left everywhere, the choice is forgotten too.
  await leave(one, true)
  const again = await connect(CAT, 'cat')
  assert.equal(await watch(again), 'here')
  await leave(again)
})

/** Names the Claude account of a place; says what it is told. */
const rename = (token: string, name: string, more = '') => call(w, 'PUT', `/v1/connect?profile=${name}${more}`, { ...from(), 'x-connection': token })
const footer = () => w.posts.at(-1).embeds[0].footer?.text

test('two Claude accounts of one person: their alerts are apart and say whose they are', async () => {
  const [one, two] = [await connect(CAT, 'cat', 'The \u202eCat\n'), await connect(CAT, 'cat', 'The \u202eCat\n')]
  const there = { id: '1212121212121212', model: 'claude-fable-5-2' }
  await report(one, there)
  assert.equal(footer(), 'Effort 25 at xhigh · normally 40') // no name, no change
  assert.deepEqual((await rename(one, 'main', '&watch=auto')).body, { watch: 'here', profile: 'main' })
  assert.deepEqual((await rename(two, 'alt', '&watch=auto')).body, { watch: 'here', profile: 'alt' }) // each has its own
  assert.deepEqual((await call(w, 'PUT', '/v1/connect?watch=auto', { ...from(), 'x-connection': two })).body, { watch: 'here', profile: 'alt' })
  await wait(GATHER * 1.4)
  assert.equal((await report(one, there)).body.posted, true)
  assert.equal(footer(), 'The Cat (main) · Effort 25 at xhigh · normally 40')
  await wait(GATHER * 1.4)
  assert.equal((await report(two, there)).body.posted, true)
  assert.equal(footer(), 'The Cat (alt) · Effort 25 at xhigh · normally 40')
  await report(two, { ...there, event: 'standard' })
  assert.equal(footer(), 'The Cat (alt)')
  assert.equal((await report(one, there)).body.reason, 'repeat')
  // A key for the web belongs to the account of the place that made it.
  const web = (await webKey(two)).body.token
  await report(web, { ...there, surface: 'web' })
  assert.equal(footer(), 'The Cat (alt) · Effort 25 at xhigh · normally 40')
  assert.deepEqual([Object.keys((await memory(web)).routed), Object.keys((await memory(one)).routed)], [['claude-fable-5-2'], []])
  // Gone with the last place that has it, and with the name taken back.
  await leave(two)
  assert.deepEqual(Object.keys((await memory(web)).routed), ['claude-fable-5-2'])
  assert.deepEqual((await rename(web, '')).body, {})
  assert.deepEqual((await rename(web, 'alt')).body, { profile: 'alt' })
  assert.deepEqual((await memory(web)).routed, {})
  await leave(one, true)
})

test('people with the same news share a message that says who has which account', async () => {
  const [ann, cat, ben] = [await connect(ANN, 'ann', 'Ann'), await connect(CAT, 'cat'), await connect(BEN, 'ben')]
  await rename(cat, 'work')
  const there = { id: '3434343434343434', model: 'claude-sonnet-5-5' }
  await report(ann, there)
  await report(cat, there)
  await report(ben, there)
  await wait(GATHER * 1.6)
  assert.equal(said().at(-1), `<@${CAT}> <@${BEN}>`)
  assert.equal(footer(), 'cat (work) · Effort 25 at xhigh · normally 40')
  for (const token of [ann, cat, ben]) await leave(token, true)
})

test('a profile name is short and plain, or refused', async () => {
  const token = await connect(CAT, 'cat')
  for (const bad of ['toolong', 'a b', '%3C%40%3E', 'MAIN', 'a:b']) assert.equal((await rename(token, bad)).status, 400, bad)
  assert.equal((await rename('f'.repeat(64), 'main')).status, 401)
  await leave(token)
})

test('disconnected: the token is worth nothing, and the mod is told instead of posting namelessly', async () => {
  const token = await connect(BEN, 'ben')
  assert.equal((await call(w, 'DELETE', '/v1/connect', { ...from(), 'x-connection': token })).status, 200)
  w.posts.length = 0
  const refused = await report(token, { id: 'dddddddddddddddd' })
  assert.deepEqual([refused.status, refused.body], [401, { error: 'not connected' }])
  assert.equal(w.posts.length, 0)
})

test('a sign-in nobody uses is deleted, and one that checks in stays', async () => {
  const [ann, ben] = [await connect(ANN, 'ann'), await connect(BEN, 'ben')]
  const checkIn = async (token: string) => (await call(w, 'PUT', '/v1/connect', { ...from(), 'x-connection': token })).status
  await wait(KEEP * 0.6)
  assert.equal(await checkIn(ann), 200)
  await wait(KEEP * 0.6)
  assert.equal(await checkIn(ben), 401) // silent for too long
  assert.equal(await checkIn(ann), 200)
  const before = w.posts.length
  assert.equal((await report(ben, { id: 'eeeeeeeeeeeeeeee' })).status, 401)
  assert.equal((await report(ann, { id: 'eeeeeeeeeeeeeeee' })).body.posted, true)
  // Cleaning up touches the relay's own records, never a message: Discord is only ever posted to.
  assert.equal(w.posts.length, before + 1)
  assert.deepEqual([...new Set(w.calls)], ['POST'])
})
