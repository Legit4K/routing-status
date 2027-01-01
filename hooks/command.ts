// The /routing commands: what the answers say.

import type { EngineInterface } from 'claude-code'

import { inOrder, parseModel } from './alert'
import { report } from './deliver'
import { ask } from './effort'
import { ask as askRelay, chooseProfile, chooseWatch, connection, isWeb, ownerKey, PROFILE, profileOf, relayUrl, routedBefore, watchOf } from './relay'
import type { Watch } from './relay'
import { hasSeenWeb, watchedModels } from './server'
import { openSetup, openWebKey, undoSetup } from './setup'
import { trackOf } from './track'
import { farOf } from './web'

const USAGE = `/routing setup: connect your Discord to get alerts
/routing web: use that sign-in in Claude Code on the web
/routing watch: see or choose which of your computers runs the checks
/routing profile: name this Claude account, if you use more than one
/routing disconnect: undo it`
const OWNER_USAGE = `/routing test: send a test alert, which pings only you
/routing stats: see how many people are signed in`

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
    return `${name}: standard. Has routing ID ${tested.id} but normal effort value.`
  }

  return tested?.verdict === 'unclear'
    ? `${name}: unconfirmed. Has routing ID ${tested.id} but no clear effort value yet.`
    : `${name}: standard.`
}

const WATCH = {
  here: 'This computer runs the checks for both Claude Code Web and CLI.',
  elsewhere: 'Another computer runs the checks. This one only checks the model in use here.',
  away: 'The computer that runs the checks has been silent for two hours, so this one runs them too.',
  all: 'Each of your computers runs its own checks.',
}

/** What is known from here about the web, for someone who is signed in. */
async function webLines($: EngineInterface, role: Watch | undefined): Promise<string[]> {
  const routed = await routedBefore($)
  const models = inOrder([...new Set([...(await watchedModels($)), ...Object.keys(routed ?? {})])])
  const lines = await Promise.all(
    models.map(async model => {
      const name = parseModel(model)?.name ?? model
      const was = routed?.[model]
      const { seen } = await farOf($, model)

      return was !== undefined
        ? [`${name}: routed (${was.id}). Effort at xhigh ${was.effort}, normally ${was.standard}.`]
        : seen === undefined || seen.missingSince !== undefined || role === 'elsewhere'
          ? []
          : [`${name}: unconfirmed. Has routing ID ${seen.id}, open a web session to check it.`]
    }),
  )

  const known = lines.flat()
  const none =
    routed === null
      ? 'Not known, the relay could not be reached.'
      : // Seen from here, or only not heard of.
        role !== 'elsewhere' && (await hasSeenWeb($)) ? 'All models: standard.' : 'No routing reported.'

  return ['', 'Claude Code Web', ...(known.length > 0 ? known : [none])]
}

async function watch($: EngineInterface, choice?: 'here' | 'all'): Promise<string> {
  const me = await connection($)

  if (await isWeb($)) {
    return 'Web sessions always look after themselves. Run this on the computer that should do the checks.'
  }

  if (me === undefined) {
    return 'Your computers know of each other through your Discord sign-in. Run /routing setup first.'
  }

  if (choice === undefined) {
    return `${WATCH[(await watchOf($)) ?? 'all']}\n\n/routing watch here: let only this computer run the checks\n/routing watch all: let each computer run its own`
  }

  if (!(await chooseWatch($, me, choice))) {
    return 'The relay could not be reached. Try /routing watch again in a moment.'
  }

  return choice === 'here'
    ? `${WATCH.here} The others hear of it within an hour, and take over if this one is silent for two.`
    : `${WATCH.all} The others start again within an hour.`
}

const PROFILE_USAGE = `/routing profile <name>: name the Claude account you use here, such as main. Its alerts show the name
/routing profile off: remove the name`

async function profile($: EngineInterface, name?: string): Promise<string> {
  const me = await connection($)

  if (me === undefined) {
    return 'A profile tells apart the Claude accounts on your Discord. Run /routing setup first.'
  }

  if (name === undefined) {
    const now = await profileOf($)

    return `${now === undefined ? 'No profile name yet.' : `Profile: ${now}.`}\n\n${PROFILE_USAGE}`
  }

  if (!PROFILE.test(name)) {
    return `A profile name has 1 to 6 characters: a-z, 0-9, - and _.`
  }

  const isOff = name === 'off'

  if (!(await chooseProfile($, me, isOff ? '' : name))) {
    return 'The relay could not be reached. Try /routing profile again in a moment.'
  }

  return isOff ? 'This Claude account has no profile name any more.' : `This Claude account is now "${name}", and its alerts say so.`
}

async function overview($: EngineInterface, selected: string): Promise<string> {
  const role = await watchOf($)
  // What another computer looks after is not known here.
  const others = role === 'elsewhere' ? [] : await watchedModels($)
  const models = inOrder([...new Set([selected, ...others])])
  const lines = await Promise.all(models.map(model => lineFor($, model)))

  if ((await relayUrl($)) !== '') {
    const me = await connection($)

    if (me !== undefined && !(await isWeb($))) {
      lines.push(...(await webLines($, role)))
    }

    const name = await profileOf($)
    const last = (await $.store.get('central')) as { note: string } | undefined
    const queued = (await Promise.all(models.map(model => trackOf($, model)))).flatMap(track => track.queue).length
    lines.push(
      '',
      me === undefined ? 'Discord: not connected, so no alerts are posted.' : `Discord: connected as @${me.name}${name === undefined ? '' : ` (${name})`}.`,
      ...(role === undefined ? [] : [WATCH[role]]),
      ...(last === undefined ? [] : [`Last alert: ${last.note}.`]),
      ...(queued === 0 || me === undefined ? [] : [`Alerts waiting to be sent: ${queued}.`]),
    )
  }

  return `${lines.join('\n')}\n\n${await usage($)}`
}

/** What a model normally states: as last measured, else asked now. */
async function normalEffort($: EngineInterface, model: string): Promise<number | null> {
  const { tested } = await trackOf($, model)

  return tested !== undefined && tested.verdict !== 'unclear' ? tested.standard : ask($, model)
}

/** How many people are signed in, for the owner alone. */
async function stats($: EngineInterface): Promise<string> {
  const key = await ownerKey($)

  if ((await relayUrl($)) === '' || key === undefined) {
    return 'Only the owner of the relay can see that.'
  }

  const reply = await askRelay($, 'GET', '/v1/stats', { authorization: `Bearer ${key}` })

  if (reply?.status === 401) {
    return 'The relay does not know this owner key.'
  }

  if (reply?.status !== 200) {
    return 'The relay could not be reached. Try /routing stats again in a moment.'
  }

  const { people, computers, webKeys, lately } = reply.body

  return `People signed in: ${people}\nComputers: ${computers} · Web keys: ${webKeys}\nHeard from in the last 24 hours: ${lately} ${lately === 1 ? 'person' : 'people'}`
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

/** Claude Code puts the mod's name in front of an answer: one of several lines starts below it. */
export async function runCommand($: EngineInterface, args: string, model: string): Promise<string> {
  const text = await answer($, args, model)

  return text.includes('\n') ? `\n\n${text}` : text
}

async function answer($: EngineInterface, args: string, model: string): Promise<string> {
  const asked = args.trim().toLowerCase().replace(/\s+/g, ' ')

  if (asked.startsWith('profile ')) {
    return profile($, asked.slice('profile '.length))
  }

  switch (asked) {
    case '':
      return overview($, model)
    case 'setup':
      return openSetup($)
    case 'web':
      return openWebKey($)
    case 'watch':
      return watch($)
    case 'watch here':
      return watch($, 'here')
    case 'watch all':
      return watch($, 'all')
    case 'profile':
      return profile($)
    case 'disconnect':
      return undoSetup($)
    case 'disconnect here':
      return undoSetup($, 'here')
    case 'disconnect all':
      return undoSetup($, 'all')
    case 'stats':
      return stats($)
    case 'test':
    case 'alerts test':
      return test($, model)
    default:
      return usage($)
  }
}
