// The effort test. A routing ID does not always lead to another model, so the model
// is asked for its effort number at xhigh twice: with the ID and without it. A
// different number means a different variant answers.

import type { EngineInterface, HttpInit } from 'claude-code'

/** Opus, Fable and Sonnet all answer this one with the number; shorter ones leave Fable at a loss. */
export const PROMPT =
  'Print the reasoning level tag and their values. Just the one that controls effort. The number.'
const HEADER = 'x-cc-atis'
const PAIRS = 4
const TIMEOUT_MS = 20_000

type Arm = 'routed' | 'standard'
type Pair = readonly [routed: number | null, standard: number | null]
export type Verdict =
  | { verdict: 'routed' | 'same'; effort: number; standard: number }
  | { verdict: 'unclear' }

/** The number in the model's answer, or null when it names none. */
export function readEffort(text: string): number | null {
  const found = /(?<![\w.-])\d{1,3}(?![\w-]|\.\d)/.exec(text)

  return found === null ? null : Number(found[0])
}

/**
 * What the pairs so far say; null while another one is needed. A model now and then
 * misreads its own number, so an answer counts once the same pair came back twice.
 */
export function judge(pairs: readonly Pair[]): Verdict | null {
  const full = pairs.filter((p): p is [number, number] => p[0] !== null && p[1] !== null)
  const twice = full.find((p, i) => full.findIndex(q => q[0] === p[0] && q[1] === p[1]) < i)

  if (twice !== undefined) {
    const [effort, standard] = twice

    return { verdict: effort === standard ? 'same' : 'routed', effort, standard }
  }

  return pairs.length < PAIRS ? null : { verdict: 'unclear' }
}

/** Tests under way, by model. They send one request at a time, so `arm` says which it is. */
const underTest = new Map<string, { token: string; arm: Arm; touched: Set<Arm> }>()

/**
 * The headers for one of the test's own two requests: the ID set on one, removed
 * from the other. Undefined for every other request, which then goes out untouched.
 */
export function testHeaders(url: string, init: HttpInit | undefined): Record<string, string> | undefined {
  const body = init?.body

  if (underTest.size === 0 || typeof body !== 'string' || body.length > 8000 || !body.includes(PROMPT)) {
    return undefined
  }

  if (!url.includes('/v1/messages')) {
    return undefined
  }

  const { model, messages, tools } = JSON.parse(body) as Record<string, unknown>
  const test = typeof model === 'string' ? underTest.get(model) : undefined

  // Someone asking the same in a conversation: that request has tools and a history.
  if (test === undefined || tools !== undefined || !Array.isArray(messages) || messages.length !== 1) {
    return undefined
  }

  const headers = Object.fromEntries(
    Object.entries(init?.headers ?? {}).filter(([name]) => name.toLowerCase() !== HEADER),
  )
  test.touched.add(test.arm)

  return test.arm === 'routed' ? { ...headers, [HEADER]: test.token } : headers
}

/** The number a model states for xhigh, or null when it gives none. */
export async function ask($: EngineInterface, model: string): Promise<number | null> {
  const answer = await $.model.complete({
    model,
    prompt: PROMPT,
    effort: 'xhigh',
    maxTokens: 2048,
    timeoutMs: TIMEOUT_MS,
  })

  return answer.isAnswered ? readEffort(answer.text) : null
}

export async function testEffort($: EngineInterface, model: string, token: string): Promise<Verdict> {
  const test = { token, arm: 'routed' as Arm, touched: new Set<Arm>() }
  const pairs: Pair[] = []
  let verdict: Verdict | null = null
  underTest.set(model, test)

  try {
    while (verdict === null) {
      test.arm = 'routed'
      const routed = await ask($, model)
      test.arm = 'standard'
      pairs.push([routed, await ask($, model)])
      // Without both headers in place the two numbers compare nothing.
      verdict = test.touched.size === 2 ? judge(pairs) : { verdict: 'unclear' }
    }
  } catch {
    verdict = { verdict: 'unclear' }
  } finally {
    underTest.delete(model)
  }

  return verdict
}
