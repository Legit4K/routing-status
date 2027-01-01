import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { test } from 'node:test'

import { parseModel, routingId } from '../../hooks/alert.ts'
import { drawnModels, headline, imagePath, message } from '../src/message.ts'
import { EYES } from './relay.ts'

test('a model id gives its class and a display name', () => {
  assert.deepEqual(parseModel('claude-opus-5-6'), { family: 'opus', name: 'Opus 5.6' })
  assert.deepEqual(parseModel('claude-haiku-5-5-20261001'), { family: 'haiku', name: 'Haiku 5.5' })
  assert.deepEqual(parseModel('claude-3-5-sonnet-20241022'), { family: 'sonnet', name: 'Sonnet 3.5' })
  assert.deepEqual(parseModel('claude-opus-6'), { family: 'opus', name: 'Opus 6' })
  for (const bad of ['fabl', 'claude-', 'claude-opus', 'claude-opus-5-5-@everyone', 'gpt-6-1', ''])
    assert.equal(parseModel(bad), null, bad)
})

test('a versioned token is reduced to its pin; others are kept whole', () => {
  assert.equal(routingId('5d0c41b7e2f8963a'), '5d0c41b7e2f8963a')
  assert.equal(routingId('v1.5d0c41b7e2f8963a.x.y.z'), '5d0c41b7e2f8963a')
})

/** 31 Dec 2026, 20:42:30 UTC. A picture's address carries the minute. */
const AT = Date.UTC(2026, 11, 31, 20, 42, 30)
const FACTS = { model: 'claude-opus-5-5', id: 'faeb107f00c0ffee', effort: 25, standard: 40 }
const VIEW = { users: [] as string[], at: AT, images: 'https://r.example' }

test('the owner routed: the role first, then them, both above the embed', () => {
  assert.deepEqual(message({ event: 'routed', ...FACTS }, { ...VIEW, role: '99', users: ['1'] }), {
    content: `<@&99> <@1> ${EYES}`,
    allowed_mentions: { parse: [], roles: ['99'], users: ['1'] },
    embeds: [
      {
        image: { url: 'https://r.example/routed/opus-5-5/faeb107f/29979162.png' },
        color: 0x10b981,
        footer: { text: 'Effort 25 at xhigh · normally 40' },
      },
    ],
  })
})

test('a test looks like the real thing, says so below, and lets only the owner be pinged', () => {
  const real = message({ event: 'routed', ...FACTS }, { ...VIEW, role: '99', users: ['1'] })
  const m = message({ event: 'routed', ...FACTS }, { ...VIEW, role: '99', users: ['1'], isTest: true })
  assert.equal(m.content, real.content) // the role is shown…
  assert.deepEqual(m.allowed_mentions, { parse: [], roles: [], users: ['1'] }) // …but not notified
  const footer = { text: 'Test · Effort 25 at xhigh · normally 40' }
  assert.deepEqual(m.embeds, [{ title: 'A new model has entered testing!', ...real.embeds[0], footer }])
})

test('the first routing in a while has a title above its picture', () => {
  const [card] = message({ event: 'routed', ...FACTS }, { ...VIEW, users: ['1'], isNew: true }).embeds
  assert.equal(card!.title, 'A new model has entered testing!')
  assert.ok(card!.image)
  assert.equal('description' in card!, false)
})

test('de-routed: the people it is about, in rose', () => {
  const m = message({ event: 'standard', ...FACTS }, { ...VIEW, users: ['1', '2'] })
  assert.equal(m.content, `<@1> <@2> ${EYES}`)
  assert.deepEqual(m.allowed_mentions, { parse: [], roles: [], users: ['1', '2'] })
  assert.equal(m.embeds[0]!.color, 0xf43f5e)
  assert.equal('footer' in m.embeds[0]!, false) // the picture and the mention say it all
})

test('an alert from the web says so in the picture, and only there', () => {
  const [routed] = message({ event: 'routed', ...FACTS }, { ...VIEW, users: ['1'], isWeb: true }).embeds
  assert.equal(routed!.image!.url, 'https://r.example/web/routed/opus-5-5/faeb107f/29979162.png')
  assert.equal(routed!.footer?.text, 'Effort 25 at xhigh · normally 40')
  const [standard] = message({ event: 'standard', ...FACTS }, { ...VIEW, users: ['1'], isWeb: true }).embeds
  assert.equal(standard!.image!.url, 'https://r.example/web/standard/opus-5-5/29979162.png')
  assert.equal('footer' in standard!, false)
})

test('nobody to mention: no text above, and words below', () => {
  const m = message({ event: 'routed', ...FACTS }, { ...VIEW, who: 'Owner' })
  assert.equal('content' in m, false)
  assert.equal(m.embeds[0]!.footer?.text, 'Owner · Effort 25 at xhigh · normally 40')
})

test('with no picture for the model, the headline is the title', () => {
  const later = { event: 'routed', ...FACTS, model: 'claude-newname-9-1' } as const
  const [card] = message(later, VIEW).embeds
  assert.equal('image' in card!, false)
  assert.equal(card!.title, 'Newname 9.1 is routing to faeb107f')
  const [first] = message(later, { ...VIEW, isNew: true }).embeds
  assert.deepEqual([first!.title, first!.description], ['A new model has entered testing!', 'Newname 9.1 is routing to faeb107f'])
  assert.equal(message(later, { ...VIEW, isWeb: true }).embeds[0]!.title, 'Newname 9.1 is routing to faeb107f on Claude Code Web')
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
