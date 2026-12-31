// The /routing commands: what the answers say.

import type { EngineInterface } from 'claude-code'

import { parseModel } from './alert'
import { report } from './deliver'
import { connection, ownerKey, relayUrl } from './relay'
import { openSetup, undoSetup } from './setup'
import { trackOf } from './track'

const USAGE = `/routing setup: connect your Discord, to be mentioned in alerts
/routing disconnect: undo that`
const OWNER_USAGE = '/routing test: send a test alert, which pings only you'

const SAMPLE = { event: 'test', id: '0000000000000000', effort: 25, standard: 40 } as const

async function usage($: EngineInterface): Promise<string> {
  return (await ownerKey($)) === undefined ? USAGE : `${USAGE}\n${OWNER_USAGE}`
}

async function overview($: EngineInterface, model: string): Promise<string> {
  const { state, routing, tested, queue } = await trackOf($, model)
  const name = parseModel(model)?.name ?? model
  const lines = [
    state === 'routed' && routing !== undefined
      ? `${name}: routed (${routing.id}). Effort at xhigh ${routing.effort}, normally ${routing.standard}.`
      : `${name}: standard.`,
  ]

  if (tested?.verdict === 'same') {
    lines.push(`Has routing ID ${tested.id}, but the effort number is the standard one (${tested.effort}).`)
  } else if (tested?.verdict === 'unclear') {
    lines.push(`Has routing ID ${tested.id}. The effort test gave no clear answer and will be repeated.`)
  }

  if ((await relayUrl($)) !== '') {
    const me = await connection($)
    const last = (await $.store.get('central')) as { note: string } | undefined
    lines.push(
      me === undefined ? 'Discord: not connected, so alerts mention nobody.' : `Discord: connected as @${me.name}.`,
      ...(last === undefined ? [] : [`Last alert: ${last.note}.`]),
      ...(queue.length === 0 ? [] : [`Alerts waiting to be sent: ${queue.length}.`]),
    )
  }

  return `${lines.join('\n')}\n\n${await usage($)}`
}

/** A made-up alert to the channel, for the owner alone. */
async function test($: EngineInterface, model: string): Promise<string> {
  if ((await relayUrl($)) === '' || (await ownerKey($)) === undefined) {
    return `Only the owner of the channel can send a test.\n\n${USAGE}`
  }

  return `Test alert: ${(await report($, { ...SAMPLE, model })).note}`
}

export async function runCommand($: EngineInterface, args: string, model: string): Promise<string> {
  switch (args.trim().toLowerCase().replace(/\s+/g, ' ')) {
    case '':
      return overview($, model)
    case 'setup':
      return openSetup($)
    case 'disconnect':
      return undoSetup($)
    case 'test':
    case 'alerts test':
      return test($, model)
    default:
      return usage($)
  }
}
