// /routing setup: a pane that connects a person's Discord, so that alerts mention
// them. They sign in on Discord's own page; this side only waits for the answer.

import { atom, read, update } from 'claude-code'
import type { EngineInterface, RenderElement, RenderInput } from 'claude-code'

import type { SetupView } from '../types'
import { INVITE } from './alert'
import { checkLink, connection, disconnect, openLink, relayUrl } from './relay'

export const SETUP_PANE = 'routing-setup'
const ASK_EVERY_MS = 3_000

const setup = atom({ plugin: 'routing-status', key: 'setup' } as const, null, { shape: 'setup-2' })

/** The link being waited for. A newer one, or Skip, ends the waiting for an older one. */
let awaited: string | undefined

export async function openSetup($: EngineInterface): Promise<string> {
  if ((await relayUrl($)) === '') {
    return 'There is no relay to connect to.'
  }

  const me = await connection($)

  if (me !== undefined) {
    return `Your Discord is connected as @${me.name}: you are mentioned in Dev Mode (${INVITE}) when you are routed or de-routed.\nTo undo that: /routing disconnect`
  }

  const link = await openLink($)

  if (link === null) {
    return 'The relay could not be reached. Try /routing setup again in a moment.'
  }

  const { url, code, token } = link
  awaited = token
  await update($, setup, (): SetupView => ({ url, code }))
  await $.ui.open({ id: SETUP_PANE, title: 'Connect your Discord', focus: true, closeOnEscape: true, holdToasts: true, rows: 11 })
  void wait($, token)

  // Also said here: a pane may have no room for the link, or not open at all.
  return `Connect your Discord to be mentioned when you are routed or de-routed.
1. Join Dev Mode: https://${INVITE}
2. Open ${url} and continue with Discord. It should show the code ${code}.`
}

async function wait($: EngineInterface, token: string): Promise<void> {
  await $.clock.sleep(ASK_EVERY_MS)

  if (awaited !== token) {
    return
  }

  const state = await checkLink($, token).catch(() => 'pending' as const)

  if (state === 'pending') {
    return wait($, token)
  }

  awaited = undefined
  await $.ui.close({ id: SETUP_PANE }).catch(() => undefined)
  $.ui.log(
    state === 'expired'
      ? 'The sign-in link has expired. Run /routing setup for a new one.'
      : `Connected as @${state.name}. You will be mentioned in Dev Mode when you are routed or de-routed.`,
  )
}

async function skip($: EngineInterface): Promise<void> {
  awaited = undefined
  await $.ui.close({ id: SETUP_PANE })
  $.ui.log('Skipped. Your routings are posted as "Public user" and nobody is mentioned. Changed your mind? /routing setup')
}

export async function undoSetup($: EngineInterface): Promise<string> {
  const me = await connection($)

  if (me === undefined) {
    return 'No Discord is connected. Connect yours: /routing setup'
  }

  return (await disconnect($, me))
    ? `Disconnected @${me.name}, and the relay has deleted your Discord ID. Alerts already posted stay in the channel.`
    : 'The relay could not be reached, so you are still connected. Try again in a moment.'
}

export async function drawSetup($: EngineInterface, e: RenderInput<'Pane'>): Promise<RenderElement> {
  const { Box, Text, Button, Link } = $.ui.resolve(e)
  const view = await read($, setup)

  if (view === null) {
    return <Text dimColor>Run /routing setup to start.</Text>
  }

  const { url, code } = view

  return (
    <Box flexDirection="column" gap={1}>
      <Text>Be mentioned in Dev Mode when you are routed or de-routed.</Text>
      <Text>
        <Text dimColor>1 </Text>Join the server: <Link href={`https://${INVITE}`}>{INVITE}</Link>
      </Text>
      <Text>
        <Text dimColor>2 </Text>Sign in: <Link href={url}>{url.replace('https://', '')}</Link>
      </Text>
      <Text>
        It should show the code <Text weight="bold" color="success">{code}</Text>
        <Text dimColor>. Waiting for you…</Text>
      </Text>
      <Text dimColor>Your Discord name will be visible in that channel.</Text>
      <Box flexDirection="row" gap={1}>
        <Button key="copy" variant="primary" autoFocus onPress={press => void $.ui.copy({ text: url, surface: press.surface })}>
          Copy sign-in link
        </Button>
        <Button key="skip" onPress={() => void skip($)}>
          Skip
        </Button>
      </Box>
    </Box>
  )
}
