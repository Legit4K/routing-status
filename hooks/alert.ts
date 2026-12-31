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

export type Alert = Facts & { event: 'routed' | 'standard' }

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
