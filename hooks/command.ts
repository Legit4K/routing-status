// The /routing commands: what the answers say.

import type { EngineInterface } from 'claude-code'

import { inOrder, parseModel } from './alert'
import { report } from './deliver'
import { ask } from './effort'
import { connection, ownerKey, relayUrl } from './relay'
import { watchedModels } from './server'
import { openSetup, openWebKey, undoSetup } from './setup'
import { trackOf } from './track'

const USAGE = `/routing setup: connect your Discord, to be mentioned in alerts
/routing web: use that sign-in in Claude Code on the web
/routing disconnect: undo it`
const OWNER_USAGE = '/routing test: send a test alert, which pings only you'

async function usage($: EngineInterface): Promise<string> {
  return (await ownerKey($)) === undefined ? USAGE : `${USAGE}\n${OWNER_USAGE}`
}

/** One model in one line. */
async function lineFor($: EngineInterface, model: string): Promise<string> {
  const { state, routing, tested } = await trackOf($, model)
  const name = parseModel(model)?.name ?? model

  if (state === 'routed' && routing !== undefined) {
    return `${name}: routed (${routing.id}). Effort at xhigh ${routing.effort}, normally ${routing.standard}.`
  }

  if (tested?.verdict === 'same') {
    return `${name}: standard. Has routing ID ${tested.id}, but the effort number is the standard one (${tested.effort}).`
  }

  return tested?.verdict === 'unclear'
    ? `${name}: has routing ID ${tested.id}. The effort test gave no clear answer and will be repeated.`
    : `${name}: standard.`
}

async function overview($: EngineInterface, selected: string): Promise<string> {
  const models = inOrder([...new Set([selected, ...(await watchedModels($))])])
  const lines = await Promise.all(models.map(model => lineFor($, model)))

  if ((await relayUrl($)) !== '') {
    const me = await connection($)
    const last = (await $.store.get('central')) as { note: string } | undefined
    const queued = (await Promise.all(models.map(model => trackOf($, model)))).flatMap(track => track.queue).length
    lines.push(
      '',
      me === undefined ? 'Discord: not connected, so alerts mention nobody.' : `Discord: connected as @${me.name}.`,
      ...(last === undefined ? [] : [`Last alert: ${last.note}.`]),
      ...(queued === 0 ? [] : [`Alerts waiting to be sent: ${queued}.`]),
    )
  }

  return `${lines.join('\n')}\n\n${await usage($)}`
}

/** What a model normally states: as last measured, else asked now. */
async function normalEffort($: EngineInterface, model: string): Promise<number | null> {
  const { tested } = await trackOf($, model)

  return tested !== undefined && tested.verdict !== 'unclear' ? tested.standard : ask($, model)
}

/** A made-up alert to the channel, for the owner alone. */
async function test($: EngineInterface, model: string): Promise<string> {
  if ((await relayUrl($)) === '' || (await ownerKey($)) === undefined) {
    return `Only the owner of the channel can send a test.\n\n${USAGE}`
  }

  for (const candidate of new Set([model, ...(await watchedModels($))])) {
    const standard = await normalEffort($, candidate)

    if (standard !== null) {
      // Made up but the normal number, which is the model's own. Routed ones have been lower so far.
      const effort = Math.floor(standard * 0.6)
      const { note } = await report($, { event: 'test', model: candidate, id: '0000000000000000', effort, standard })

      return `Test alert: ${note}`
    }
  }

  return 'No model gave its effort number, so no test alert was sent. Try again in a moment.'
}

export async function runCommand($: EngineInterface, args: string, model: string): Promise<string> {
  switch (args.trim().toLowerCase().replace(/\s+/g, ' ')) {
    case '':
      return overview($, model)
    case 'setup':
      return openSetup($)
    case 'web':
      return openWebKey($)
    case 'disconnect':
      return undoSetup($)
    case 'disconnect here':
      return undoSetup($, 'here')
    case 'disconnect all':
      return undoSetup($, 'all')
    case 'test':
    case 'alerts test':
      return test($, model)
    default:
      return usage($)
  }
}
