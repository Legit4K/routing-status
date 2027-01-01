// What a Discord message says. Every word in it comes from here or from checked parts.

import { parseModel } from '../../hooks/alert.ts'
import type { Alert } from '../../hooks/alert.ts'

const EMERALD = 0x10b981
const ROSE = 0xf43f5e
/** The server's own animated emoji, after the mentions. */
const EYES = '<a:EYES:1552856444821311578>'

/** Above the first routing of a class in a while. */
const NEW_MODEL = 'A new model has entered testing!'

export type Embed = {
  title?: string
  description?: string
  color: number
  image?: { url: string }
  footer?: { text: string }
}

/** The part of a routing ID that is short enough to say. */
export const shortId = (id: string) => id.slice(0, 8)

type Said = Pick<Alert, 'event' | 'model' | 'id'>

/** What an alert says. The picture carries it; without one, the message's own text. */
export function headline({ event, model, id }: Said): string {
  const name = parseModel(model)?.name ?? model

  return event === 'standard' ? `${name} has been de-routed` : `${name} is routing to ${shortId(id)}`
}

// The pictures are drawn ahead (art/draw.ts), for these models. The relay stamps the
// ID and the time into them.
const DRAWN_CLASSES = ['opus', 'sonnet', 'haiku', 'fable']
const DRAWN_VERSIONS = [4, 5, 6, 7].flatMap(major => [
  `${major}`,
  ...Array.from({ length: 10 }, (_, minor) => `${major}-${minor}`),
])

export function drawnModels(): string[] {
  return DRAWN_CLASSES.flatMap(family => DRAWN_VERSIONS.map(version => `claude-${family}-${version}`))
}

/** Where the relay serves the picture of an alert from `at`; null where there is none. */
export function imagePath({ event, model, id }: Said, at: number, isWeb = false): string | null {
  const [, family = '', version = ''] = /^claude-([a-z]+)-(\d+(?:-\d)?)(?:-\d{8})?$/.exec(model) ?? []

  if (!DRAWN_CLASSES.includes(family) || !DRAWN_VERSIONS.includes(version)) {
    return null
  }

  const minute = String(Math.floor(at / 60_000)).padStart(8, '0')
  const place = isWeb ? 'web/' : ''

  if (event === 'standard') {
    return `${place}standard/${family}-${version}/${minute}.png`
  }

  return /^[0-9a-f]{8}/.test(id) ? `${place}routed/${family}-${version}/${shortId(id)}/${minute}.png` : null
}

export type View = {
  /** The role to ping, and the people the alert is about; both go above the embed. */
  role?: string
  users: string[]
  /** Who it is about, in words: when nobody is mentioned, or to say which Claude account it is. */
  who?: string
  at: number
  images: string
  /** It is about Claude Code on the web. */
  isWeb?: boolean
  /** Nobody was routed in this class for a while. */
  isNew?: boolean
  /** Looks like the real thing with all its parts, but the role is only shown, not notified. */
  isTest?: boolean
}

export function message(alert: Alert, { role, users, who, at, images, isWeb = false, isTest = false, isNew = isTest }: View) {
  const { event, effort, standard } = alert
  const picture = imagePath(alert, at, isWeb)
  const words = `${headline(alert)}${isWeb ? ' on Claude Code Web' : ''}`
  const below = [
    ...(isTest ? ['Test'] : []),
    ...(who === undefined ? [] : [who]),
    ...(event === 'routed' ? [`Effort ${effort} at xhigh`, `normally ${standard}`] : []),
  ]
  const card: Embed = {
    ...(isNew && { title: NEW_MODEL }),
    ...(picture !== null
      ? { image: { url: `${images}/${picture}` } }
      : isNew ? { description: words } : { title: words }),
    color: event === 'routed' ? EMERALD : ROSE,
    // Discord draws the footer right below the picture.
    ...(below.length > 0 && { footer: { text: below.join(' · ') } }),
  }
  // Only a mention in the message's own text pings, and only for the IDs allowed here.
  const mentions = [...(role === undefined ? [] : [`<@&${role}>`]), ...users.map(id => `<@${id}>`)]
  const content = mentions.length === 0 ? '' : [...mentions, EYES].join(' ')

  return {
    ...(content !== '' && { content }),
    allowed_mentions: { parse: [], roles: role === undefined || isTest ? [] : [role], users },
    embeds: [card],
  }
}
