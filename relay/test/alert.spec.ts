import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { test } from 'node:test'

import { parseModel, routingId } from '../../hooks/alert.ts'
import { drawnModels, headline, imagePath, message } from '../src/message.ts'

test('a model id gives its class and a display name', () => {
  assert.deepEqual(parseModel('claude-opus-5-6'), { family: 'opus', name: 'Opus 5.6' })
  assert.deepEqual(parseModel('claude-haiku-5-5-20261001'), { family: 'haiku', name: 'Haiku 5.5' })
  assert.deepEqual(parseModel('claude-3-5-sonnet-20241022'), { family: 'sonnet', name: 'Sonnet 3.5' })
  assert.deepEqual(parseModel('claude-opus-6'), { family: 'opus', name: 'Opus 6' })
  for (const bad of ['fabl', 'claude-', 'claude-opus', 'claude-opus-5-5-@everyone', 'gpt-6-1', ''])
    assert.equal(parseModel(bad), null, bad)
})

test('a versioned token is reduced to its pin; others are kept whole', () => {
  assert.equal(routingId('3a08539708ff90d8'), '3a08539708ff90d8')
  assert.equal(routingId('v1.3a08539708ff90d8.x.y.z'), '3a08539708ff90d8')
})

/** 31 Dec 2026, 20:42:30 UTC. A picture's address carries the minute. */
const AT = Date.UTC(2026, 11, 31, 20, 42, 30)
const FACTS = { model: 'claude-opus-5-5', id: 'faeb107f7a55f82d', effort: 25, standard: 40 }
const VIEW = { users: [] as string[], at: AT, images: 'https://r.example' }

test('the owner routed: the role first, then them, both above the embed', () => {
  assert.deepEqual(message({ event: 'routed', ...FACTS }, { ...VIEW, role: '99', users: ['1'] }), {
    content: '<@&99> <@1>',
    allowed_mentions: { parse: [], roles: ['99'], users: ['1'] },
    embeds: [
      {
        image: { url: 'https://r.example/routed/opus-5-5/faeb107f/29979162.png' },
        color: 0x10b981,
        footer: { text: 'Effort 25 at xhigh, normally 40 · discord.gg/devmode' },
      },
    ],
  })
})

test('a test looks like the real thing, says so below, and lets only the owner be pinged', () => {
  const real = message({ event: 'routed', ...FACTS }, { ...VIEW, role: '99', users: ['1'] })
  const m = message({ event: 'routed', ...FACTS }, { ...VIEW, role: '99', users: ['1'], isTest: true })
  assert.equal(m.content, real.content) // the role is shown…
  assert.deepEqual(m.allowed_mentions, { parse: [], roles: [], users: ['1'] }) // …but not notified
  const footer = { text: 'Test · Effort 25 at xhigh, normally 40 · discord.gg/devmode' }
  assert.deepEqual(m.embeds, [{ ...real.embeds[0], footer }])
})

test('de-routed: the people it is about, in rose', () => {
  const m = message({ event: 'standard', ...FACTS }, { ...VIEW, users: ['1', '2'] })
  assert.equal(m.content, '<@1> <@2>')
  assert.deepEqual(m.allowed_mentions, { parse: [], roles: [], users: ['1', '2'] })
  assert.equal(m.embeds[0]!.color, 0xf43f5e)
  assert.equal(m.embeds[0]!.footer.text, 'discord.gg/devmode')
})

test('an alert from the web says so', () => {
  const m = message({ event: 'routed', ...FACTS }, { ...VIEW, users: ['1'], isWeb: true })
  assert.equal(m.embeds[0]!.footer.text, 'Claude Code Web · Effort 25 at xhigh, normally 40 · discord.gg/devmode')
  assert.equal(message({ event: 'standard', ...FACTS }, { ...VIEW, isWeb: true }).embeds[0]!.footer.text, 'Claude Code Web · discord.gg/devmode')
})

test('nobody to mention: no text above, and words below', () => {
  const m = message({ event: 'routed', ...FACTS }, { ...VIEW, who: 'Public user' })
  assert.equal('content' in m, false)
  assert.equal(m.embeds[0]!.footer.text, 'Public user · Effort 25 at xhigh, normally 40 · discord.gg/devmode')
})

test('with no picture for the model, the headline is the title', () => {
  const later = { event: 'routed', ...FACTS, model: 'claude-newname-9-1' } as const
  const [card] = message(later, VIEW).embeds
  assert.equal('image' in card!, false)
  assert.equal(card!.title, 'Newname 9.1 is routing to faeb107f')
  assert.equal(headline({ ...later, event: 'standard' }), 'Newname 9.1 has been de-routed')
  assert.equal(imagePath({ ...FACTS, event: 'routed', model: 'claude-3-5-sonnet-20241022' }, AT), null)
  // Only the digits of a hex ID can be stamped into a picture.
  assert.equal(imagePath({ ...FACTS, event: 'routed', id: 'pin_New-1' }, AT), null)
})

test('every picture an alert can ask for is ready for its ID and time', () => {
  const has = (path: string) => existsSync(new URL(`../public/${path}`, import.meta.url))
  assert.equal(drawnModels().length, 176)
  for (const model of drawnModels())
    for (const event of ['routed', 'standard'])
      assert.ok(has(`base/${event}/${model.slice('claude-'.length)}.bin`), `${event} ${model}`)
  assert.equal(imagePath({ ...FACTS, event: 'routed', model: 'claude-opus-5-6' }, AT), 'routed/opus-5-6/faeb107f/29979162.png')
  assert.equal(imagePath({ ...FACTS, event: 'standard', model: 'claude-opus-6' }, AT), 'standard/opus-6/29979162.png')
})
