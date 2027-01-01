import { DurableObject } from 'cloudflare:workers'

import { decide, EMPTY, isAnyoneRouted, routedOnWeb } from './ledger.ts'
import type { Ledger, Options, Recent, Report } from './ledger.ts'
import { message } from './message.ts'
import type { View } from './message.ts'

export type ChannelEnv = {
  DISCORD_WEBHOOK: string
  ROLE_ID: string
  PUBLIC_MODE: string
  DAILY_CAP: string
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
/** Who is signed in on one computer, and when it last said that it is still in use. */
type Connection = { user: string; at: number; isWeb?: true }
/** Which of a person's computers does the checks, as one of them is told; `away`: another, but it is silent. */
export type Watch = 'here' | 'elsewhere' | 'away' | 'all'
const ALL = 'all'
/** News about one variant: posted at `until`, for those who came after the last message. */
type Gathering = { report: Report; users: string[]; until: number; images: string; tries: number }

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
const TRIES = 120

/** What is kept about a person besides their places. */
const aboutPerson = (user: string) => [`recent:${user}`, `watch:${user}`]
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

  async closeLink(id: string, user: { id: string; name: string }): Promise<boolean> {
    const link = await this.link(id)

    if (link === undefined || link.name !== undefined) {
      return false
    }

    await this.ctx.storage.put({
      [`link:${id}`]: { ...link, name: user.name } satisfies Link,
      [`user:${link.token}`]: { user: user.id, at: Date.now() } satisfies Connection,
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
      const user = await this.userOf(token)

      if (user === null) {
        return false
      }

      const keys = (await this.placesOf(user)).filter(([, { isWeb }]) => isWeb === true).map(([place]) => place)
      await this.ctx.storage.delete(keys.slice(0, Math.max(0, keys.length - WEB_KEYS + 1)))
      await this.ctx.storage.put(`user:${key}`, { user, at: Date.now(), isWeb: true } satisfies Connection)
      await this.planSweep()

      return true
    })
  }

  /** `others`: in how many other places the same person is signed in. */
  async stateOf(token: string): Promise<{ state: 'pending' | 'connected' | 'expired'; name?: string; others?: number }> {
    const user = await this.userOf(token)
    const others = user === null ? undefined : (await this.placesOf(user)).length - 1
    const id = await this.ctx.storage.get<string>(`wait:${token}`)
    const link = id === undefined ? undefined : await this.link(id)

    return link?.name !== undefined
      ? { state: 'connected', name: link.name, others: others ?? 0 }
      : { state: link === undefined ? 'expired' : 'pending', ...(others !== undefined && { others }) }
  }

  async userOf(token: string): Promise<string | null> {
    return (await this.ctx.storage.get<Connection>(`user:${token}`))?.user ?? null
  }

  /**
   * The computer is still in use; null when its sign-in is gone. One of a person's
   * computers does the checks for all: the first that asks, until they choose another
   * (`here`) or want each to do its own (`all`). `choice` is null for the web, and for
   * mods from before 2.4.
   */
  async checkIn(token: string, choice: string | null): Promise<{ watch?: Watch } | null> {
    return this.inTurn(async () => {
      const connection = await this.ctx.storage.get<Connection>(`user:${token}`)

      if (connection === undefined) {
        return null
      }

      const now = Date.now()
      await this.ctx.storage.put(`user:${token}`, { ...connection, at: now } satisfies Connection)
      await this.planSweep()

      if (choice === null || connection.isWeb === true) {
        return {}
      }

      const key = `watch:${connection.user}`
      const before = choice === 'here' ? token : choice === 'all' ? ALL : await this.ctx.storage.get<string>(key)
      const there = before === undefined ? undefined : await this.ctx.storage.get<Connection>(`user:${before}`)
      // None yet, or it has signed out since.
      const chosen = before === ALL || there !== undefined ? before! : token
      await this.ctx.storage.put(key, chosen)

      if (chosen === token || chosen === ALL) {
        return { watch: chosen === ALL ? 'all' : 'here' }
      }

      return { watch: now - there!.at >= (Number(this.env.AWAY_MS) || AWAY_MS) ? 'away' : 'elsewhere' }
    })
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
    const left = new Set(all.filter(([, connection]) => now - connection.at < keep).map(([, { user }]) => user))
    const keys = gone.flatMap(([key, { user }]) => (left.has(user) ? [key] : [key, ...aboutPerson(user)]))

    for (let i = 0; i < keys.length; i += BATCH) {
      await this.ctx.storage.delete(keys.slice(i, i + BATCH))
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
    const user = await this.userOf(token)

    if (user === null) {
      return
    }

    const places = (await this.placesOf(user)).map(([place]) => place)
    const gone = isAll ? places : [`user:${token}`]
    const keys = gone.length === places.length ? [...gone, ...aboutPerson(user)] : gone

    for (let i = 0; i < keys.length; i += BATCH) {
      await this.ctx.storage.delete(keys.slice(i, i + BATCH))
    }
  }

  // ---- reports

  report(report: Report, hasKey: boolean, user: string | null, images: string): Promise<Outcome> {
    return this.inTurn(async () => {
      // The owner's key and Discord account came together: from now on the account alone
      // says that it is the owner, where there is no key. Only Discord can vouch for it.
      const owner = await this.ctx.storage.get<string>('owner')

      if (hasKey && user !== null && user !== owner) {
        await this.ctx.storage.put('owner', user)
      }

      return this.handle(report, hasKey || (user !== null && user === owner), hasKey, user ?? undefined, images)
    })
  }

  /** The models this person is routed on, on the web, as last reported. */
  async memoryOf(user: string): Promise<ReturnType<typeof routedOnWeb>> {
    const isOwner = user === (await this.ctx.storage.get<string>('owner'))

    return routedOnWeb(await this.ctx.storage.get<Recent>(`recent:${isOwner ? 'owner' : user}`))
  }

  private async handle(
    report: Report,
    isOwner: boolean,
    hasKey: boolean,
    user: string | undefined,
    images: string,
  ): Promise<Outcome> {
    const { PUBLIC_MODE, DAILY_CAP, USER_CAP, ROLE_ID } = this.env
    const options: Options = {
      mode: PUBLIC_MODE === 'mention' || PUBLIC_MODE === 'post' ? PUBLIC_MODE : 'off',
      dailyCap: Number(DAILY_CAP) || 0,
      userCap: Number(USER_CAP) || 0,
    }
    const key = `recent:${isOwner ? 'owner' : user}`
    const before = (await this.ctx.storage.get<Ledger>('ledger')) ?? EMPTY
    const recent = isOwner || user !== undefined ? await this.ctx.storage.get<Recent>(key) : undefined
    const now = Date.now()
    const sender = { isOwner, hasKey, ...(user !== undefined && { user }) }
    const decision = decide(before, recent, report, now, sender, options)
    const { post, role, mention, reason, ledger, recent: after } = decision

    if (post) {
      const isGathered = !isOwner && mention && (await this.gather(report, user!, images, now))

      if (!isGathered) {
        const users = mention ? [user!] : []
        const isTest = report.event === 'test'
        const isNew = isTest || (decision.isFirst && !(await this.isStillRouted(report.model, now)))
        const who = users.length > 0 ? undefined : isOwner ? 'Owner' : 'Public user'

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
    const owner = (await this.ctx.storage.get<string>('owner')) ?? ''
    const places = await this.ctx.storage.list<Connection>({ prefix: 'user:' })
    const recents = await this.ctx.storage.list<Recent>({ prefix: 'recent:' })
    const people = [...recents].map(([key, recent]): [string, Recent] => {
      const user = key.slice('recent:'.length)

      return [user === 'owner' ? owner : user, recent]
    })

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

  private async gather(report: Report, user: string, images: string, now: number): Promise<boolean> {
    const open = await this.ctx.storage.get<Gathering>(this.nameOf(report))

    if (open === undefined) {
      return false
    }

    await this.ctx.storage.put(this.nameOf(report), { ...open, images, users: [...new Set([...open.users, user])] })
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
        const isPosted = await this.post(open.report, { users, images: open.images, at: now })
        const until = Date.now() + this.gatherMs
        const next: Gathering = isPosted ? { ...open, users: rest, until, tries: 0 } : { ...open, until, tries: open.tries + 1 }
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
