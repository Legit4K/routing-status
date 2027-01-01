// /routing setup: a pane that connects a person's Discord, so that alerts mention
// them. They sign in on Discord's own page; this side only waits for the answer.

import { atom, read, update } from 'claude-code'
import type { EngineInterface, RenderElement, RenderInput } from 'claude-code'

import type { SetupView } from '../types'
import { INVITE } from './alert'
import { checkLink, connection, disconnect, isWeb, keyLine, openLink, otherPlaces, relayUrl, webKey } from './relay'

export const SETUP_PANE = 'routing-setup'
const PANE = { id: SETUP_PANE, focus: true, closeOnEscape: true, holdToasts: true, rows: 12 } as const
const ASK_EVERY_MS = 3_000

const setup = atom({ plugin: 'routing-status', key: 'setup' } as const, null, { shape: 'setup-5' })

/** The link being waited for. A newer one, or Skip, ends the waiting for an older one. */
let awaited: string | undefined

export async function openSetup($: EngineInterface): Promise<string> {
  if ((await relayUrl($)) === '') {
    return 'There is no relay to connect to.'
  }

  const me = await connection($)

  if (me !== undefined) {
    return `Your Discord is connected as @${me.name}: you are mentioned in Dev Mode (${INVITE}) when you are routed or de-routed.\nClaude Code on the web too: /routing web\nTo undo that: /routing disconnect`
  }

  const link = await openLink($)

  if (link === null) {
    return 'The relay could not be reached. Try /routing setup again in a moment.'
  }

  const { url, code, token } = link
  awaited = token
  await update($, setup, (): SetupView => ({ step: 'sign-in', url, code }))
  await $.ui.open({ ...PANE, title: 'Connect your Discord' })
  void wait($, token).catch(() => undefined) // cut off when the mod is unloaded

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

  if (state === 'expired') {
    await $.ui.close({ id: SETUP_PANE }).catch(() => undefined)
    $.ui.log('The sign-in link has expired. Run /routing setup for a new one.')

    return
  }

  // On the web the next session would not know: the pane stays, with a line to keep.
  if (await isWeb($)) {
    await showKey($)
    $.ui.log(`Connected as @${state.name} for this session. To stay connected on the web, follow the steps in the pane.`)

    return
  }

  await update($, setup, (): SetupView => ({ step: 'offer', name: state.name }))
  $.ui.log(
    `Connected as @${state.name}. You will be mentioned in Dev Mode when you are routed or de-routed. To connect Claude Code on the web too: /routing web`,
  )
}

/** Copies the key; where the app does not allow that, shows it to be copied by hand. */
async function copyKey($: EngineInterface, line: string, surface: 'terminal' | 'desktop' | 'vscode' | 'mobile'): Promise<void> {
  const { isCopied } = await $.ui.copy({ text: line, surface }).catch(() => ({ isCopied: false }))
  const copy = isCopied ? ('done' as const) : ('by-hand' as const)
  // Said in the pane: it holds back pop-ups while it is open.
  await update($, setup, now => (now?.step === 'keep' ? { ...now, copy } : now))
}

async function offerTaken($: EngineInterface): Promise<void> {
  if (!(await showKey($))) {
    $.ui.log('The relay could not be reached. Try /routing web in a moment.')
  }
}

async function skip($: EngineInterface): Promise<void> {
  awaited = undefined
  await $.ui.close({ id: SETUP_PANE })
  $.ui.log('Skipped, so no alerts are posted about you. Changed your mind? /routing setup')
}

/** /routing web: the key that connects web sessions, for someone signed in here. */
export async function openWebKey($: EngineInterface): Promise<string> {
  if ((await connection($)) === undefined) {
    return openSetup($)
  }

  const { isPlaced } = await $.ui.open({ ...PANE, title: 'Claude Code on the web' })

  if (!isPlaced) {
    return 'The key is shown in a pane, and none can open here. Run /routing web in a terminal window or on claude.ai/code.'
  }

  return (await showKey($))
    ? 'Your web key is ready in the pane. It connects Claude Code on the web without another sign-in.'
    : 'The relay could not be reached. Try /routing web again in a moment.'
}

async function showKey($: EngineInterface): Promise<boolean> {
  const key = await webKey($)

  if (key === null) {
    await $.ui.close({ id: SETUP_PANE }).catch(() => undefined)

    return false
  }

  const domain = (await relayUrl($)).replace(/^https?:\/\//, '')
  const here = await isWeb($)
  await update($, setup, (): SetupView => ({ step: 'keep', line: keyLine(key), name: key.name, domain, isWeb: here }))

  return true
}

const NOT_REACHED = 'The relay could not be reached, so you are still connected. Try again in a moment.'

/** `where`: this place alone, or every one; asked for when there is more than one. */
export async function undoSetup($: EngineInterface, where?: 'here' | 'all'): Promise<string> {
  const me = await connection($)

  if (me === undefined) {
    return 'No Discord is connected. Connect yours: /routing setup'
  }

  const others = where === undefined ? await otherPlaces($, me) : 0

  if (others === null) {
    return NOT_REACHED
  }

  if (others > 0) {
    return `You are also connected in ${others === 1 ? 'one other place' : `${others} other places`}, such as the web or another computer.
/routing disconnect here: only this one
/routing disconnect all: everywhere, which deletes your Discord ID`
  }

  if (!(await disconnect($, me, { isAll: where === 'all' }))) {
    return NOT_REACHED
  }

  const alsoThere = (await isWeb($)) ? ' You can take ROUTING_STATUS_KEY out of your cloud environment.' : ''

  return where === 'here'
    ? `Disconnected @${me.name} here. Other places stay connected.${alsoThere}`
    : `Disconnected @${me.name}, and the relay has deleted your Discord ID. Alerts already posted stay in the channel.${alsoThere}`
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
        <Text>Web sessions forget who you are, so save your key there once, @{view.name}.</Text>
        {view.isWeb ? (
          <Text>Below the Chatbox click "Cloud" {'>'} Edit environment:</Text>
        ) : (
          <Text>
            On <Link href="https://claude.ai/code">claude.ai/code</Link>, below the Chatbox click "Cloud" {'>'} Edit environment:
          </Text>
        )}
        <Text>
          <Text dimColor>1 </Text>Environment variables: paste the key.
        </Text>
        <Text>
          <Text dimColor>2 </Text>Network access: allow {view.domain}
        </Text>
        <Text dimColor>New web sessions then start connected. The key only allows alerts about you, but keep it to yourself.</Text>
        {view.copy === 'done' && <Text color="success">Key copied. Paste it there now.</Text>}
        {view.copy === 'by-hand' && <Text>{view.line}</Text>}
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

  if (view.step === 'offer') {
    return (
      <Box flexDirection="column" gap={1}>
        <Text>
          Connected as <Text weight="bold">@{view.name}</Text>.
        </Text>
        <Text>Do you also use Claude Code on the web? It can share this sign-in.</Text>
        <Box flexDirection="row" gap={1}>
          <Button key="web" variant="primary" autoFocus onPress={() => void offerTaken($)}>
            Set up the web too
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
