import assert from 'node:assert/strict'
import { test } from 'node:test'

import { testEffort, testHeaders } from '../../hooks/effort.ts'

const URL = 'https://api.anthropic.com/v1/messages?beta=true'
const TOKEN = 'v1.aaaaaaaaaaaaaaaa.x.y.z'
const M = 'claude-opus-5-5'

/** A stand-in engine: sends each completion through the header hook, as the real one does. */
function engine(says: (id: string | undefined, n: number) => string, isHooked = true) {
  const sent: Record<string, string>[] = []
  const $ = {
    model: {
      complete: async (r: any) => {
        const body = JSON.stringify({ model: r.model, max_tokens: r.maxTokens + 2048, messages: [{ role: 'user', content: r.prompt }] })
        const own = { 'X-CC-Atis': '[redacted]', 'x-app': 'cli' }
        const headers = (isHooked ? testHeaders(URL, { body, headers: own }) : undefined) ?? own
        sent.push(headers)
        const text = says((headers as any)['x-cc-atis'], sent.length)
        return text === 'fail' ? { isAnswered: false, reason: 'api-error' } : { isAnswered: true, text }
      },
    },
  }
  return { $: $ as any, sent }
}

test('one request carries the routing ID, the other none, and other headers stay', async () => {
  const { $, sent } = engine(id => (id === undefined ? '40' : '25'))
  assert.deepEqual(await testEffort($, M, TOKEN), { verdict: 'routed', effort: 25, standard: 40 })
  const withId = { 'x-app': 'cli', 'x-cc-atis': TOKEN }
  assert.deepEqual(sent, [withId, { 'x-app': 'cli' }, withId, { 'x-app': 'cli' }])
})

test('the same number either way is the standard model', async () => {
  const { $, sent } = engine(() => 'The effort is **40**.')
  assert.deepEqual(await testEffort($, M, TOKEN), { verdict: 'same', effort: 40, standard: 40 })
  assert.equal(sent.length, 4)
})

test('failing requests, or a hook that never ran, are unclear', async () => {
  assert.deepEqual(await testEffort(engine(() => 'fail').$, M, TOKEN), { verdict: 'unclear' })
  assert.deepEqual(await testEffort(engine(() => '40', false).$, M, TOKEN), { verdict: 'unclear' })
})

test('no other request is touched, during a test or after it', async () => {
  const body = (over: object) => JSON.stringify({ model: M, messages: [{ role: 'user', content: 'Print reasoning effort number' }], ...over })
  const during: unknown[] = []
  const { $ } = engine(id => {
    during.push(
      testHeaders(URL, { body: body({ tools: [] }), headers: {} }), // the person asking it in a conversation
      testHeaders(URL, { body: body({ messages: ['Print reasoning effort number', 'a', 'b'] }), headers: {} }),
      testHeaders(URL, { body: body({ model: 'claude-sonnet-5-5' }), headers: {} }),
      testHeaders('https://api.anthropic.com/api/event_logging', { body: body({}), headers: {} }),
      testHeaders(URL, undefined),
    )
    return id === undefined ? '40' : '25'
  })
  await testEffort($, M, TOKEN)
  assert.equal(during.every(h => h === undefined), true)
  assert.equal(testHeaders(URL, { body: body({}), headers: {} }), undefined)
})
