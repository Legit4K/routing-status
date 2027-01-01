// What an alert is, and how model and routing IDs read. Pure, and shared by the mod
// and the relay.

/** The Discord server where the alerts are posted. */
export const INVITE = 'discord.gg/devmode'

export type Facts = {
  model: string
  /** The routing ID; for `standard`, the one that ended. */
  id: string
  /** The effort number the model reports at xhigh with the routing ID… */
  effort: number
  /** …and without it. The two differ, or there is no alert. */
  standard: number
}

export type Alert = Facts & {
  event: 'routed' | 'standard'
  /** About Claude Code on the web, which is routed apart from the terminal. */
  surface?: 'web'
}

/** "claude-opus-5-5[1m]" → "claude-opus-5-5"; "Opus 5.5" → "claude-opus-5-5". */
export function normaliseModel(raw: string): string {
  const id = raw
    .trim()
    .toLowerCase()
    .replace(/\[[^\]]*\]$/, '')
    .replace(/[\s.]+/g, '-')

  return id.startsWith('claude-') ? id : `claude-${id}`
}

/** "claude-opus-5-6" → opus, "Opus 5.6"; null for anything not spelled like a model id. */
export function parseModel(model: string): { family: string; name: string } | null {
  const modern = /^claude-([a-z]+)-(\d{1,2})(?:-(\d{1,2}))?(?:-\d{8})?$/.exec(model)
  const old = /^claude-(\d{1,2})(?:-(\d{1,2}))?-([a-z]+)(?:-\d{8})?$/.exec(model)
  const [family, major, minor] = modern
    ? [modern[1], modern[2], modern[3]]
    : [old?.[3], old?.[1], old?.[2]]

  if (family === undefined || major === undefined) {
    return null
  }

  const version = minor === undefined ? major : `${major}.${minor}`

  return { family, name: `${family.charAt(0).toUpperCase()}${family.slice(1)} ${version}` }
}

/** The part of a token that names the variant: "v1.<pin>.x.y.z" → the pin, else all of it. */
export function routingId(token: string): string {
  return /^v\d+\.([^.]+)\./.exec(token)?.[1] ?? token
}

// Which models are watched: the current one of each class. Haiku is left out, since it
// never states its effort number and so cannot be tested.

/** In the order they are tested. */
const CLASSES = ['opus', 'fable', 'sonnet']

const classOf = (model: string) => CLASSES.indexOf(parseModel(model)?.family ?? '')

/** The current model of each class, from the list behind /model: its first one there, main section first. */
export function currentModels(body: unknown): string[] {
  const config = (body as { model_selector_config?: unknown } | null)?.model_selector_config
  const lists = Array.isArray(config) ? config : []
  const listed = lists.flatMap((c: { models?: unknown } | null) => (Array.isArray(c?.models) ? c.models : []))
  const known = listed.filter(
    (m: { id?: unknown } | null): m is { id: string; section?: string } => typeof m?.id === 'string',
  )
  const byRank = [...known.filter(m => m.section === 'main'), ...known.filter(m => m.section !== 'main')]

  return CLASSES.flatMap((_, i) => byRank.find(m => classOf(m.id) === i)?.id ?? [])
}

/** By class, as they are tested; the others after them. Within a class, as given. */
export function inOrder(models: readonly string[]): string[] {
  const rank = (model: string) => (classOf(model) === -1 ? CLASSES.length : classOf(model))

  return [...models].sort((a, b) => rank(a) - rank(b))
}
