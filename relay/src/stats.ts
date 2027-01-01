// How many people are signed in: numbers alone, for the owner.

const DAY = 86_400_000

export type Stats = { people: number; computers: number; webKeys: number; /** People heard from within a day. */ lately: number }

export function statsOf(places: Iterable<{ user: string; at: number; isWeb?: true }>, now: number): Stats {
  const all = [...places]
  const people = (some: typeof all) => new Set(some.map(({ user }) => user)).size
  const webKeys = all.filter(({ isWeb }) => isWeb === true).length

  return {
    people: people(all),
    computers: all.length - webKeys,
    webKeys,
    lately: people(all.filter(({ at }) => now - at < DAY)),
  }
}
