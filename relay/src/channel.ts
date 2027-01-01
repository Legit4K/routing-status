import { DurableObject } from 'cloudflare:workers'

import { decide, EMPTY, isAnyoneRouted, routedOnWeb, withProfiles } from './ledger.ts'
import type { Ledger, Options, Recent, Report } from './ledger.ts'
import type { Person } from './discord.ts'
import { message } from './message.ts'
import type { View } from './message.ts'
import { statsOf } from './stats.ts'
import type { Stats } from './stats.ts'

export type ChannelEnv = {
  DISCORD_WEBHOOK: string
  ROLE_ID: string
  PUBLIC_MODE: string
  USER_CAP: string
  /** How long news about one variant is gathered into one message; another value for tests. */
  GATHER_MS?: string
  /** How long a sign-in lasts that is not used, and how often that is looked at; other values for tests. */
  KEEP_MS?: string
  SWEEP_MS?: string
  /** How long the computer that does the checks may be silent; another value for tests. */
  AWAY_MS?: string
}

export type Outcome = { isDelivered: boolean; posted: boolean; reason: string }

/** A sign-in under way: `name` once Discord has said who it is. */
type Link = { code: string; token: string; until: number; name?: string }
/** Who is signed in on one computer, and when it last said that it is still in use. `profile`: their name for the Claude account there. */
type Connection = { user: string; at: number; isWeb?: true; profile?: string }
export type Someone = Pick<Connection, 'user' | 'profile'>
/** Who does the checks, by profile ('' without one): a place, or all. Before 2.7 a person had no profiles, and this was the place alone. */
type Chosen = Record<string, string>
/** Which of a person's computers does the checks, as one of them is told; `away`: another, but it is silent. */
export type Watch = 'here' | 'elsewhere' | 'away' | 'all'
const ALL = 'all'
/** News about one variant: posted at `until`, for those who came after the last message. */
type Gathering = { report: Report; users: string[]; labels?: string[]; until: number; images: string; tries: number }

const LINK_MS = 600_000
const DAY_MS = 86_400_000
const KEEP_DAYS = 30
/** Two check-ins of the computer that does the checks: it says hello once an hour. */
const AWAY_MS = DAY_MS / 12
/** Web keys one person may have; asking for another drops the oldest. */
const WEB_KEYS = 5
/** As many keys as storage deletes in one go. */
const BATCH = 128
/** Discord takes 2000 characters, and each mention has about 23. */
const MENTIONS = 80
/** More names than this in one message say nothing any more. */
const LABELS = 10
const TRIES = 120

/** What is kept about a person besides their places. */
const aboutPerson = (user: string) => [`name:${user}`, `recent:${user}`, `watch:${user}`]
const letters = 'abcdefghijklmnopqrstuvwxyz234567'
const random = (length: number) => [...crypto.getRandomValues(new Uint8Array(length))]

/** The one channel: its memory, its posts one after another, and who is signed in. */
export class Channel extends DurableObject<ChannelEnv> {
  private queue: Promise<unknown> = Promise.resolve()

  private inTurn<T>(work: () => Promise<T>): Promise<T> {
    const run = this.queue.then(work)
    this.queue = run.catch(() => undefined)

    return run
  }

  // ---- signing in. Tokens arrive here as digests, so none can be read back.

  async openLink(token: string): Promise<{ id: string; code: string }> {
    const id = random(10).map(n => letters[n % 32]).join('')
    const code = random(4).map(n => n % 10).join('')
    const until = Date.now() + LINK_MS
    await this.ctx.storage.put({ [`link:${id}`]: { code, token, until } satisfies Link, [`wait:${token}`]: id })
    await this.wakeBy(until)

    return { id, code }
  }

  private async link(id: string): Promise<Link | undefined> {
    const link = await this.ctx.storage.get<Link>(`link:${id}`)

    return link !== undefined && link.until > Date.now() ? link : undefined
  }

  /** The code to show for a link that is still open. */
  async codeOf(id: string): Promise<string | null> {
    const link = await this.link(id)

    return link === undefined || link.name !== undefined ? null : link.code
  }

  async closeLink(id: string, user: Person): Promise<boolean> {
    const link = await this.link(id)

    if (link === undefined || link.name !== undefined) {
      return false
    }

    await this.ctx.storage.put({
      [`link:${id}`]: { ...link, name: user.name } satisfies Link,
      [`user:${link.token}`]: { user: user.id, at: Date.now() } satisfies Connection,
      [`name:${user.id}`]: user.shown,
    })
    await this.planSweep()

    return true
  }

  /** Every place where a person is signed in, the longest unheard of first. */
  private async placesOf(user: string): Promise<[key: string, connection: Connection][]> {
    const all = await this.ctx.storage.list<Connection>({ prefix: 'user:' })

    return [...all].filter(([, connection]) => connection.user === user).sort(([, a], [, b]) => a.at - b.at)
  }

  /** Another sign-in for the same person, to be used on the web; false when `token` is none itself. */
  async addWebKey(token: string, key: string): Promise<boolean> {
    return this.inTurn(async () => {
      const someone = await this.whoHas(token)

      if (someone === null) {
        return false
      }

      const { user } = someone
      const keys = (await this.placesOf(user)).filter(([, { isWeb }]) => isWeb === true).map(([place]) => place)
      await this.ctx.storage.delete(keys.slice(0, Math.max(0, keys.length - WEB_KEYS + 1)))
      await this.ctx.storage.put(`user:${key}`, { ...someone, at: Date.now(), isWeb: true } satisfies Connection)
      await this.planSweep()

      return true
    })
  }

  /** `others`: in how many other places the same person is signed in. */
  async stateOf(token: string): Promise<{ state: 'pending' | 'connected' | 'expired'; name?: string; others?: number }> {
    const user = (await this.whoHas(token))?.user ?? null
    const others = user === null ? undefined : (await this.placesOf(user)).length - 1
    const id = await this.ctx.storage.get<string>(`wait:${token}`)
    const link = id === undefined ? undefined : await this.link(id)

    return link?.name !== undefined
      ? { state: 'connected', name: link.name, others: others ?? 0 }
      : { state: link === undefined ? 'expired' : 'pending', ...(others !== undefined && { others }) }
  }

  /** The person signed in with a token, and the profile they use there. */
  async whoHas(token: string): Promise<Someone | null> {
    const { user, profile } = (await this.ctx.storage.get<Connection>(`user:${token}`)) ?? {}

    return user === undefined ? null : { user, ...(profile !== undefined && { profile }) }
  }

  /** A profile as alerts name it; undefined for someone who uses none. */
  private async labelOf({ user, profile }: Someone): Promise<string | undefined> {
    const name = profile === undefined ? undefined : await this.ctx.storage.get<string>(`name:${user}`)

    return name === undefined ? profile : `${name} (${profile})`
  }

  /**
   * The computer is still in use; null when its sign-in is gone. One of a person's
   * computers does the checks for all: the first that asks, until they choose another
   * (`here`) or want each to do its own (`all`). `choice` is null for the web, and for
   * mods from before 2.4. `name`: the profile to use here from now on, '' for none; each
   * profile has its own computer for the checks, since it is another Claude account.
   * `isWeb`: it says that it is a web session, whose sign-in is a web key from then on.
   */
  async checkIn(
    token: string,
    choice: string | null,
    name: string | null,
    isWeb: boolean,
  ): Promise<{ watch?: Watch; profile?: string } | null> {
    return this.inTurn(async () => {
      const known = await this.ctx.storage.get<Connection>(`user:${token}`)

      if (known === undefined) {
        return null
      }

      const connection: Connection = { ...known, ...(isWeb && { isWeb }) }

      const now = Date.now()
      const { profile: old, ...rest } = connection
      const profile = name === null ? old : name || undefined
      const mine = profile === undefined ? {} : { profile }
      await this.ctx.storage.put(`user:${token}`, { ...rest, ...mine, at: now } satisfies Connection)
      await this.planSweep()

      if (profile !== old) {
        await this.tidy(connection.user, await this.placesOf(connection.user))
      }

      if (choice === null || connection.isWeb === true) {
        return mine
      }

      const all = await this.chosenBy(connection.user)
      const before = choice === 'here' ? token : choice === 'all' ? ALL : all[profile ?? '']
      const there = before === undefined ? undefined : await this.ctx.storage.get<Connection>(`user:${before}`)
      // None yet, or it has signed out since.
      const chosen = before === ALL || there !== undefined ? before! : token
      await this.ctx.storage.put(`watch:${connection.user}`, { ...all, [profile ?? '']: chosen } satisfies Chosen)

      if (chosen === token || chosen === ALL) {
        return { ...mine, watch: chosen === ALL ? 'all' : 'here' }
      }

      return { ...mine, watch: now - there!.at >= (Number(this.env.AWAY_MS) || AWAY_MS) ? 'away' : 'elsewhere' }
    })
  }

  async stats(): Promise<Stats> {
    return statsOf((await this.ctx.storage.list<Connection>({ prefix: 'user:' })).values(), Date.now())
  }

  private async chosenBy(user: string): Promise<Chosen> {
    const chosen = await this.ctx.storage.get<Chosen | string>(`watch:${user}`)

    return typeof chosen === 'string' ? { '': chosen } : (chosen ?? {})
  }

  /** Forgets what was kept about the profiles a person has in no place any more; with no place at all, everything. */
  private async tidy(user: string, places: readonly [string, Connection][]): Promise<void> {
    if (places.length === 0) {
      await this.ctx.storage.delete(aboutPerson(user))

      return
    }

    const profiles = [...new Set(places.map(([, { profile }]) => profile))]
    const recent = await this.ctx.storage.get<Recent>(`recent:${user}`)
    const chosen = Object.entries(await this.chosenBy(user)).filter(([profile]) => profiles.includes(profile || undefined))
    await this.ctx.storage.put({
      [`watch:${user}`]: Object.fromEntries(chosen) satisfies Chosen,
      ...(recent !== undefined && { [`recent:${user}`]: withProfiles(recent, profiles) }),
    })
  }

  private async deleteAll(keys: readonly string[]): Promise<void> {
    for (let i = 0; i < keys.length; i += BATCH) {
      await this.ctx.storage.delete(keys.slice(i, i + BATCH))
    }
  }

  /** Makes sure that unused sign-ins are looked for, once a day. */
  private async planSweep(): Promise<void> {
    const planned = await this.ctx.storage.get<number>('sweep')

    if (planned === undefined) {
      const at = Date.now() + (Number(this.env.SWEEP_MS) || DAY_MS)
      await this.ctx.storage.put('sweep', at)
      await this.wakeBy(at)
    }
  }

  /** Forgets who has not been heard of for 30 days; the next look, or undefined when nobody is left. */
  private async sweep(now: number): Promise<number | undefined> {
    const planned = await this.ctx.storage.get<number>('sweep')

    if (planned === undefined || planned > now) {
      return planned
    }

    const keep = Number(this.env.KEEP_MS) || KEEP_DAYS * DAY_MS
    const all = [...(await this.ctx.storage.list<Connection>({ prefix: 'user:' }))]
    const gone = all.filter(([, connection]) => now - connection.at >= keep)
    const left = all.filter(([, connection]) => now - connection.at < keep)
    await this.deleteAll(gone.map(([key]) => key))

    for (const user of new Set(gone.map(([, connection]) => connection.user))) {
      await this.tidy(user, left.filter(([, connection]) => connection.user === user))
    }

    if (gone.length === all.length) {
      await this.ctx.storage.delete('sweep')

      return undefined
    }

    const next = now + (Number(this.env.SWEEP_MS) || DAY_MS)
    await this.ctx.storage.put('sweep', next)

    return next
  }

  /** Forgets one place, or all of that person's. What is remembered about their alerts goes with the last one. */
  async disconnect(token: string, isAll: boolean): Promise<void> {
    const someone = await this.whoHas(token)

    if (someone === null) {
      return
    }

    const places = await this.placesOf(someone.user)
    const left = places.filter(([place]) => !isAll && place !== `user:${token}`)
    await this.deleteAll(places.filter(place => !left.includes(place)).map(([place]) => place))
    await this.tidy(someone.user, left)
  }

  // ---- reports

  report(report: Report, hasKey: boolean, someone: Someone | null, images: string): Promise<Outcome> {
    return this.inTurn(async () => {
      // The owner's key and Discord account came together: from now on the account alone
      // says that it is the owner, where there is no key. Only Discord can vouch for it.
      const owner = await this.ctx.storage.get<string>('owner')
      const user = someone?.user ?? null

      if (hasKey && user !== null && user !== owner) {
        await this.ctx.storage.put('owner', user)
      }

      return this.handle(report, hasKey || (user !== null && user === owner), hasKey, someone ?? undefined, images)
    })
  }

  /** The models this person is routed on with that profile, on the web, as last reported. */
  async memoryOf({ user, profile }: Someone): Promise<ReturnType<typeof routedOnWeb>> {
    return routedOnWeb(await this.ctx.storage.get<Recent>(`recent:${user}`), profile)
  }

  private async handle(
    report: Report,
    isOwner: boolean,
    hasKey: boolean,
    someone: Someone | undefined,
    images: string,
  ): Promise<Outcome> {
    const { PUBLIC_MODE, USER_CAP, ROLE_ID } = this.env
    const options: Options = {
      mode: PUBLIC_MODE === 'mention' || PUBLIC_MODE === 'post' ? PUBLIC_MODE : 'off',
      userCap: Number(USER_CAP) || 0,
    }
    const user = someone?.user
    const key = `recent:${user ?? 'owner'}`
    const before = (await this.ctx.storage.get<Ledger>('ledger')) ?? EMPTY
    const recent = isOwner || user !== undefined ? await this.ctx.storage.get<Recent>(key) : undefined
    const now = Date.now()
    const sender = { isOwner, hasKey, ...someone }
    const decision = decide(before, recent, report, now, sender, options)
    const { post, role, mention, reason, ledger, recent: after } = decision

    if (post) {
      const label = someone === undefined ? undefined : await this.labelOf(someone)
      const isGathered = !isOwner && mention && (await this.gather(report, user!, label, images, now))

      if (!isGathered) {
        const users = mention ? [user!] : []
        const isTest = report.event === 'test'
        const isNew = isTest || (decision.isFirst && !(await this.isStillRouted(report.model, now)))
        const who = users.length > 0 ? label : isOwner ? 'Owner' : 'Member'

        // Remembered only once Discord has it, so a failed post can be sent again.
        if (!(await this.post(report, { users, images, at: now, isTest, isNew, ...((role || isTest) && { role: ROLE_ID }), ...(who && { who }) }))) {
          return { isDelivered: false, posted: false, reason: 'discord' }
        }

        if (!isOwner && mention) {
          await this.openGathering(report, images, now)
        }
      }
    }

    await this.ctx.storage.put({ ledger, ...(after !== undefined && { [key]: after }) })

    return { isDelivered: true, posted: post, reason }
  }

  private async isStillRouted(model: string, now: number): Promise<boolean> {
    const places = await this.ctx.storage.list<Connection>({ prefix: 'user:' })
    const recents = await this.ctx.storage.list<Recent>({ prefix: 'recent:' })
    const people = [...recents].map(([key, recent]): [string, Recent] => [key.slice('recent:'.length), recent])

    return isAnyoneRouted(people, places.values(), model, now)
  }

  // ---- one message for people with the same news. The first is told at once; whoever
  // follows within the minute shares the next message, when that minute is over.

  private get gatherMs(): number {
    return Number(this.env.GATHER_MS) || 60_000
  }

  private nameOf = ({ event, model, id, surface }: Report) => `news:${surface ?? 'cli'}/${event}/${model}/${id}`

  private async openGathering(report: Report, images: string, now: number): Promise<void> {
    const until = now + this.gatherMs
    await this.ctx.storage.put(this.nameOf(report), { report, images, users: [], until, tries: 0 } satisfies Gathering)
    await this.wakeBy(until)
  }

  private async gather(report: Report, user: string, label: string | undefined, images: string, now: number): Promise<boolean> {
    const open = await this.ctx.storage.get<Gathering>(this.nameOf(report))

    if (open === undefined) {
      return false
    }

    const labels = [...(open.labels ?? []), ...(label === undefined ? [] : [label])]
    await this.ctx.storage.put(this.nameOf(report), { ...open, images, users: [...new Set([...open.users, user])], labels })
    await this.wakeBy(Math.max(open.until, now))

    return true
  }

  private async wakeBy(at: number): Promise<void> {
    const set = await this.ctx.storage.getAlarm()

    if (set === null || set > at) {
      await this.ctx.storage.setAlarm(at)
    }
  }

  override alarm(): Promise<void> {
    return this.inTurn(async () => {
      const now = Date.now()
      const wake: number[] = []

      for (const [key, open] of await this.ctx.storage.list<Gathering>({ prefix: 'news:' })) {
        if (open.until > now) {
          wake.push(open.until)
          continue
        }

        if (open.users.length === 0 || open.tries >= TRIES) {
          await this.ctx.storage.delete(key)
          continue
        }

        const [users, rest] = [open.users.slice(0, MENTIONS), open.users.slice(MENTIONS)]
        const { labels = [] } = open
        const who = labels.length > 0 && labels.length <= LABELS ? labels.join(', ') : undefined
        const isPosted = await this.post(open.report, { users, images: open.images, at: now, ...(who && { who }) })
        const until = Date.now() + this.gatherMs
        const next: Gathering = isPosted ? { ...open, users: rest, labels: [], until, tries: 0 } : { ...open, until, tries: open.tries + 1 }
        await this.ctx.storage.put(key, next)
        wake.push(until)
      }

      for (const [key, link] of await this.ctx.storage.list<Link>({ prefix: 'link:' })) {
        if (link.until > now) {
          wake.push(link.until)
        } else {
          await this.ctx.storage.delete([key, `wait:${link.token}`])
        }
      }

      const swept = await this.sweep(now)

      if (swept !== undefined) {
        wake.push(swept)
      }

      if (wake.length > 0) {
        await this.wakeBy(Math.min(...wake))
      }
    })
  }

  private async post(report: Report, view: View): Promise<boolean> {
    const event = report.event === 'standard' ? 'standard' : 'routed'
    const body = message({ ...report, event }, { ...view, isWeb: report.surface === 'web' })

    try {
      const res = await fetch(`${this.env.DISCORD_WEBHOOK}?wait=true`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(10_000),
      })

      if (!res.ok) {
        console.error(`discord answered ${res.status}`)
      }

      return res.ok
    } catch {
      console.error('discord could not be reached')

      return false
    }
  }
}
