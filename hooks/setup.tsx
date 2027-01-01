// /routing setup: a pane that connects a person's Discord, so that alerts mention
// them. They sign in on Discord's own page; this side only waits for the answer.

import { atom, read, update } from 'claude-code'
import type { EngineInterface, RenderElement, RenderInput } from 'claude-code'

import type { SetupView } from '../types'
import { INVITE } from './alert'
import { checkLink, connection, disconnect, isWeb, keyLine, openLink, relayUrl } from './relay'

export const SETUP_PANE = 'routing-setup'
const ASK_EVERY_MS = 3_000

const setup = atom({ plugin: 'routing-status', key: 'setup' } as const, null, { shape: 'setup-3' })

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
  await update($, setup, (): SetupView => ({ step: 'sign-in', url, code }))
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

  // On the web the next session would not know: the pane stays, with a line to keep.
  if (state !== 'expired' && (await isWeb($))) {
    await update($, setup, (): SetupView => ({ step: 'keep', line: keyLine(state), name: state.name }))
    $.ui.log(`Connected as @${state.name} for this session. To stay connected on the web, follow the step in the pane.`)

    return
  }

  await $.ui.close({ id: SETUP_PANE }).catch(() => undefined)
  $.ui.log(
    state === 'expired'
      ? 'The sign-in link has expired. Run /routing setup for a new one.'
      : `Connected as @${state.name}. You will be mentioned in Dev Mode when you are routed or de-routed.`,
  )
}

/** Copies the key; where the app does not allow that, shows it to be copied by hand. */
async function copyKey($: EngineInterface, line: string, surface: 'terminal' | 'desktop' | 'vscode' | 'mobile'): Promise<void> {
  const { isCopied } = await $.ui.copy({ text: line, surface }).catch(() => ({ isCopied: false }))

  if (isCopied) {
    $.ui.toast('Key copied.')
  } else {
    await update($, setup, now => (now?.step === 'keep' ? { ...now, isShown: true as const } : now))
  }
}

async function skip($: EngineInterface): Promise<void> {
  awaited = undefined
  await $.ui.close({ id: SETUP_PANE })
  $.ui.log(
    (await isWeb($))
      ? 'Skipped. Nothing is posted about your web sessions. Changed your mind? /routing setup'
      : 'Skipped. Your routings are posted as "Public user" and nobody is mentioned. Changed your mind? /routing setup',
  )
}

export async function undoSetup($: EngineInterface): Promise<string> {
  const me = await connection($)

  if (me === undefined) {
    return 'No Discord is connected. Connect yours: /routing setup'
  }

  const alsoThere = (await isWeb($)) ? ' You can take ROUTING_STATUS_KEY out of your cloud environment.' : ''

  return (await disconnect($, me))
    ? `Disconnected @${me.name}, and the relay has deleted your Discord ID. Alerts already posted stay in the channel.${alsoThere}`
    : 'The relay could not be reached, so you are still connected. Try again in a moment.'
}

export async function drawSetup($: EngineInterface, e: RenderInput<'Pane'>): Promise<RenderElement> {
  const { Box, Text, Button, Link } = $.ui.resolve(e)
  const view = await read($, setup)

  if (view === null) {
    return <Text dimColor>Run /routing setup to start.</Text>
  }

  if (view.step === 'keep') {
    return (
      <Box flexDirection="column" gap={1}>
        <Text>Connected as @{view.name}. Web sessions forget this, so save it once:</Text>
        <Text>
          <Text dimColor>1 </Text>Copy your key. It only allows alerts about you, but keep it to yourself.
        </Text>
        <Text>
          <Text dimColor>2 </Text>Open your cloud environment's settings and paste it under Environment variables.
        </Text>
        <Text dimColor>New sessions then start connected.</Text>
        {view.isShown === true && <Text>{view.line}</Text>}
        <Box flexDirection="row" gap={1}>
          <Button key="copy-key" variant="primary" autoFocus onPress={press => void copyKey($, view.line, press.surface)}>
            Copy key
          </Button>
          <Button key="done" onPress={() => void $.ui.close({ id: SETUP_PANE })}>
            Done
          </Button>
        </Box>
      </Box>
    )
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
