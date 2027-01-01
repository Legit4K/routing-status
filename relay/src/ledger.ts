// The relay's memory and its posting rules. Pure: the worker stores what comes back.

import { parseModel } from '../../hooks/alert.ts'
import type { Facts } from '../../hooks/alert.ts'

export const DAY = 86_400_000
const WINDOW = 7 * DAY
/** Classes routed this close together are one rollout, and one ping for the role. */
const ROLLOUT = DAY / 144
/** The classes a stranger may name, so nobody can put a word of their own in the channel. */
const FAMILIES = ['opus', 'sonnet', 'haiku', 'fable']

/** `test` is the owner's own check that the relay reaches the channel. */
export type Report = Facts & {
  event: 'routed' | 'standard' | 'test'
  /** From Claude Code on the web, which is routed apart from the terminal. */
  surface?: 'web'
}

/** Who sent it: the owner, someone signed in with Discord (`user`, their ID), or neither. `hasKey`: the owner's own key came along. */
export type Sender = { isOwner: boolean; hasKey?: boolean; user?: string }

export type Options = {
  /** What others than the owner get: posts that mention them, posts alone, or nothing. */
  mode: 'mention' | 'post' | 'off'
  /** Posts per UTC day about people who are not signed in. */
  dailyCap: number
  /** Posts per UTC day about one person who is. */
  userCap: number
}

export type Ledger = {
  /** "class/routing ID" → when a routing to it was last reported. */
  variants: Record<string, number>
  /** class → when the owner was last routed in it. */
  classes: Record<string, number>
  today: { day: number; posts: number }
  /** When the role was last pinged. */
  role?: number
  /** class → when someone signed in was last routed or de-routed in it. Absent before 2.5. */
  active?: Record<string, number>
}

/** The last news about one person, by model. */
type News = { news: string; at: number; facts?: { id: string; effort: number; standard: number } }
export type Recent = { models: Record<string, News>; day: number; posts: number }

const WEB = 'web/'

/** Which models a person is routed on, on the web, as last reported. A session there starts without a memory of its own. */
export function routedOnWeb(recent: Recent | undefined): Record<string, { id: string; effort: number; standard: number }> {
  return Object.fromEntries(
    Object.entries(recent?.models ?? {}).flatMap(([model, { news, facts }]) =>
      model.startsWith(WEB) && news.startsWith('routed ') && facts !== undefined ? [[model.slice(WEB.length), facts]] : [],
    ),
  )
}

/**
 * Whether someone is still routed on a model, in the terminal or on the web, perhaps for
 * longer than the ledger remembers. Whoever was not heard of for 7 days says nothing
 * about it. `heard`: when each person was, with an entry for each of their computers.
 */
export function isAnyoneRouted(
  people: Iterable<[user: string, recent: Recent]>,
  heard: Iterable<{ user: string; at: number }>,
  model: string,
  now: number,
): boolean {
  const here = new Set([...heard].filter(({ at }) => now - at < WINDOW).map(({ user }) => user))

  return [...people].some(
    ([user, { models }]) =>
      here.has(user) && [model, `${WEB}${model}`].some(place => models?.[place]?.news.startsWith('routed ') === true),
  )
}

export type Decision = {
  post: boolean
  /** Routed in a class where nobody signed in was for 7 days. Without a sign-in, a report could be made up by anyone. */
  isFirst: boolean
  /** Whether to ping the role, and the person it is about. */
  role: boolean
  mention: boolean
  reason: string
  ledger: Ledger
  recent?: Recent
}

export const EMPTY: Ledger = { variants: {}, classes: {}, today: { day: 0, posts: 0 } }

const within = (times: Record<string, number>, now: number) =>
  Object.fromEntries(Object.entries(times).filter(([, at]) => now - at < WINDOW))

/** class → when a routing in it was last reported. */
const classesOf = (variants: Ledger['variants']): Record<string, number> =>
  Object.entries(variants).reduce<Record<string, number>>((classes, [variant, at]) => {
    const family = variant.split('/')[0]!

    return { ...classes, [family]: Math.max(at, classes[family] ?? 0) }
  }, {})

export function decide(
  before: Ledger,
  recent: Recent | undefined,
  report: Report,
  now: number,
  { isOwner, hasKey = false, user }: Sender,
  { mode, dailyCap, userCap }: Options,
): Decision {
  const day = Math.floor(now / DAY)
  const ledger: Ledger = {
    variants: within(before.variants, now),
    classes: within(before.classes, now),
    today: before.today.day === day ? before.today : { day, posts: 0 },
    ...(before.role !== undefined && { role: before.role }),
    active: within(before.active ?? classesOf(before.variants), now),
  }
  const skip = (reason: string): Decision => ({ post: false, isFirst: false, role: false, mention: false, reason, ledger })

  if (report.event === 'test') {
    return isOwner ? { ...skip('owner'), post: true, mention: user !== undefined } : skip('owner-only')
  }

  if (!isOwner && mode === 'off') {
    return skip('public-off')
  }

  const isRouted = report.event === 'routed'
  const family = parseModel(report.model)?.family ?? report.model
  const variant = `${family}/${report.id}`
  const seen: Ledger = isRouted ? { ...ledger, variants: { ...ledger.variants, [variant]: now } } : ledger

  if (isOwner || user !== undefined) {
    const news = `${report.event} ${report.id}`
    const place = `${report.surface === 'web' ? WEB : ''}${report.model}`
    const last = recent?.models?.[place]
    const posts = recent?.day === day ? recent.posts : 0

    // Every computer and every web session finds out for itself, some much later: the same
    // again is never news, and neither is the end of a routing when none is going on.
    if (last?.news === news || (!isRouted && last?.news.startsWith('standard'))) {
      return skip('repeat')
    }

    if (!hasKey && posts >= userCap) {
      return skip('daily-cap')
    }

    const isOwnRouting = isOwner && isRouted
    const isRollout = now - (ledger.role ?? 0) < ROLLOUT
    const role = isOwnRouting && !(family in ledger.classes) && !isRollout

    return {
      post: true,
      isFirst: isRouted && !(family in ledger.active!),
      role,
      mention: user !== undefined && (isOwner || mode === 'mention'),
      reason: isOwner ? 'owner' : 'signed-in',
      ledger: {
        ...seen,
        active: { ...ledger.active, [family]: now },
        ...(isOwnRouting && { classes: { ...ledger.classes, [family]: now } }),
        ...(role && { role: now }),
      },
      recent: {
        models: {
          ...recent?.models,
          [place]: { news, at: now, facts: { id: report.id, effort: report.effort, standard: report.standard } },
        },
        day,
        posts: posts + 1,
      },
    }
  }

  if (!isRouted || report.surface === 'web') {
    return skip('not-signed-in')
  }

  if (variant in ledger.variants) {
    return { ...skip('recent-variant'), ledger: seen }
  }

  if (ledger.today.posts >= dailyCap) {
    return skip('daily-cap')
  }

  return {
    ...skip('new-variant'),
    post: true,
    ledger: { ...seen, today: { day, posts: ledger.today.posts + 1 } },
  }
}

const isEffort = (n: unknown): n is number => Number.isInteger(n) && (n as number) >= 0 && (n as number) <= 1000

/** A report rebuilt from checked fields, or null. Nothing else a caller sent is used. */
export function parseReport(body: unknown, isOwner: boolean): Report | null {
  if (typeof body !== 'object' || body === null) {
    return null
  }

  const { event, model, id, effort, standard, surface } = body as Record<string, unknown>
  const isEvent = event === 'routed' || event === 'standard' || (event === 'test' && isOwner)

  if (!isEvent || typeof model !== 'string' || typeof id !== 'string' || !isEffort(effort) || !isEffort(standard)) {
    return null
  }

  const family = parseModel(model)?.family
  const isKnownFamily = family !== undefined && (isOwner || FAMILIES.includes(family))
  const isId = isOwner ? /^[\w-]{4,64}$/.test(id) : /^[0-9a-f]{8,64}$/.test(id)

  return isKnownFamily && isId && effort !== standard
    ? { event, model, id, effort, standard, ...(surface === 'web' && { surface }) }
    : null
}
