import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { after, before, test } from 'node:test'
import { crc32, inflateSync } from 'node:zlib'

import { HEIGHT, pictureSvg, render, TIME_ZONE, WIDTH } from '../art/pictures.ts'
import { timeText } from '../src/stamp.ts'
import type { Sheet } from '../src/stamp.ts'
import { call, EYES, KEY, REPORT, ROLE, start } from './relay.ts'
import type { World } from './relay.ts'

/** What a PNG holds, with every checksum in it verified. */
function contentOf(png: Buffer): Buffer {
  const data: Buffer[] = []
  for (let at = 8; at < png.length; ) {
    const length = png.readUInt32BE(at)
    const body = png.subarray(at + 4, at + 8 + length)
    assert.equal(png.readUInt32BE(at + 8 + length), crc32(body), 'chunk checksum')
    if (body.toString('latin1', 0, 4) === 'IDAT') data.push(body.subarray(4))
    at += length + 12
  }
  return inflateSync(Buffer.concat(data)) // throws on a wrong checksum
}

/** A PNG's pixels, read by the same library that draws the originals. */
const pixels = (png: string) =>
  render(
    `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${WIDTH}" height="${HEIGHT}"><image width="${WIDTH}" height="${HEIGHT}" xlink:href="data:image/png;base64,${png}"/></svg>`,
  ).pixels

let w: World
before(async () => {
  w = await start()
}, { timeout: 40_000 })
after(() => w.stop())

const send = (body: unknown, key?: string, ip = '10.1.0.1') =>
  call(w, 'POST', '/v1/report', { 'cf-connecting-ip': ip, ...(key !== undefined && { authorization: `Bearer ${key}` }) }, body)

test('without a sign-in nothing is posted, whatever it is', async () => {
  for (const event of ['routed', 'standard'])
    for (const surface of [undefined, 'web'])
      assert.deepEqual((await send({ ...REPORT, event, surface })).body, { posted: false, reason: 'not-signed-in' })
  assert.equal((await send({ ...REPORT, event: 'test' })).status, 400)
  assert.equal(w.posts.length, 0)
})

test('Discord down: the report fails, and the retry still posts', async () => {
  w.answer = 500
  assert.equal((await send(REPORT, KEY)).status, 503)
  w.answer = 200
  assert.deepEqual((await send(REPORT, KEY)).body, { posted: true, reason: 'owner' })
  assert.equal(w.posts.length, 1)
  assert.equal(w.posts[0].content, `<@&${ROLE}> ${EYES}`)
  assert.equal(w.posts[0].embeds[0].title, 'A new model has entered testing!')
  assert.equal(w.posts[0].embeds[0].footer.text, 'Owner · Effort 25 at xhigh · normally 40')
  const { pathname } = new URL(w.posts[0].embeds[0].image.url)
  const minute = Number(/^\/routed\/opus-5-5\/aaaaaaaa\/(\d{8})\.png$/.exec(pathname)?.[1])
  assert.ok(Math.abs(minute - Date.now() / 60_000) < 3, pathname)
  const picture = await fetch(w.posts[0].embeds[0].image.url)
  assert.deepEqual([picture.status, picture.headers.get('content-type')], [200, 'image/png'])
})

test('two reports of one new variant at the same moment give one post', async () => {
  const before = w.posts.length
  const twin = { ...REPORT, id: 'cccccccccccccccc' }
  const both = await Promise.all([send(twin, KEY), send(twin, KEY)])
  assert.deepEqual(both.map(r => r.body.posted).sort(), [false, true])
  assert.equal(w.posts.length, before + 1)
})

test('the owner posts de-routed and test messages with the key alone', async () => {
  assert.equal((await send({ ...REPORT, event: 'standard' }, KEY)).body.posted, true)
  assert.equal(w.posts.at(-1).embeds[0].color, 0xf43f5e)
  assert.equal((await send({ ...REPORT, event: 'test' }, KEY)).body.posted, true)
  assert.match(w.posts.at(-1).embeds[0].footer.text, /^Test · Owner · Effort /)
  assert.deepEqual(w.posts.at(-1).allowed_mentions, { parse: [], roles: [], users: [] })
})

const MINUTE = 29979162 // 31 Dec 2026, 3:42 PM in New York

test('a stamped picture is what drawing the whole text would give', async () => {
  const cases = [
    ['routed', 'opus-5-6', '3a085397', MINUTE, 'Dec 31 · 3:42 PM EST'],
    ['routed', 'sonnet-5-5', 'deb01246', 29716621, 'Jul 2 · 9:01 AM EDT'],
    ['routed', 'haiku-6', 'cf8e7b9a', undefined, ''], // an address from before pictures had a time
    ['standard', 'fable-5-2', '', 29634000, 'May 6 · 12:00 AM EDT'],
    ['standard', 'opus-5-6', '', undefined, ''],
    ['web/routed', 'opus-5-6', '3a085397', MINUTE, 'Dec 31 · 3:42 PM EST'],
    ['web/standard', 'sonnet-5-6', '', 29634000, 'May 6 · 12:00 AM EDT'],
  ] as const
  for (const [kind, model, id, minute, time] of cases) {
    const event = kind.endsWith('routed') ? 'routed' : 'standard'
    const path = [kind, model, ...(id === '' ? [] : [id]), ...(minute === undefined ? [] : [minute])].join('/')
    const res = await fetch(`${w.base}/${path}.png`)
    assert.equal(res.headers.get('cache-control'), 'public, max-age=31536000, immutable', path)
    const file = Buffer.from(await res.arrayBuffer())
    assert.equal(contentOf(file).length, (WIDTH + 1) * HEIGHT, path)
    const got = pixels(file.toString('base64'))
    const want = pixels(Buffer.from(render(pictureSvg(event, `claude-${model}`, { id, time, isWeb: kind.startsWith('web/') })).asPng()).toString('base64'))
    assert.equal(got.length, WIDTH * HEIGHT * 4)
    let worst = 0
    for (let i = 0; i < got.length; i++) worst = Math.max(worst, Math.abs(got[i]! - want[i]!))
    assert.ok(worst <= 24, `${path}: a pixel is off by ${worst}`)
  }
})

test('the time follows the zone through its clock changes', () => {
  const { zone } = JSON.parse(readFileSync(new URL('../public/base/sheet.json', import.meta.url), 'utf8')) as Sheet
  const format = new Intl.DateTimeFormat('en-US', {
    timeZone: TIME_ZONE, month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short',
  })
  const start = Date.UTC(2026, 11, 1) / 60_000
  // Every 47 minutes of a year, then each minute around the changes of 2027.
  const minutes = [
    ...Array.from({ length: 11_200 }, (_, i) => start + i * 47),
    ...zone.slice(2, 4).flatMap(([from]) => Array.from({ length: 240 }, (_, i) => from - 120 + i)),
  ]
  for (const minute of minutes) {
    const want = format.format(minute * 60_000).replace(/, | at /, ' · ').replaceAll('\u202f', ' ')
    assert.equal(timeText(minute, zone), want)
  }
})

test('no picture for another model, another kind of ID or time', async () => {
  for (const path of [
    'routed/nope-1-0/3a085397', 'routed/opus-5-6/hello123', 'routed/opus-5-6/3a0853970', 'routed/opus-5-6/3A085397',
    'routed/opus-5-6', 'routed/opus-5-6/3a085397/1', 'routed/opus-5-6/3a085397/tomorrow', 'standard/opus-5-6/hello123', 'other/opus-5-6',
    'web/other/opus-5-6', 'web/opus-5-6', 'web/web/standard/opus-5-6',
  ])
    assert.equal((await fetch(`${w.base}/${path}.png`)).status, 404, path)
})

test('a wrong key, a bad body, another path or method are refused and post nothing', async () => {
  const before = w.posts.length
  const ip = '10.1.0.2'
  assert.equal((await send(REPORT, 'wrong', ip)).status, 401)
  assert.equal((await send({ ...REPORT, id: '<@&1366871093997998081>' }, KEY)).status, 400)
  assert.equal((await send('{', KEY)).status, 400)
  assert.equal((await send(`{"x":"${'a'.repeat(5000)}"}`, KEY)).status, 413)
  assert.equal((await fetch(`${w.base}/v1/report`)).status, 405)
  assert.equal((await fetch(`${w.base}/v1/other`)).status, 404)
  assert.equal(w.posts.length, before)
})

test('one address sending too much is slowed down', async () => {
  const codes = await Promise.all(Array.from({ length: 25 }, () => send(REPORT, undefined, '10.1.0.3').then(r => r.status)))
  assert.ok(codes.includes(429), codes.join())
})
