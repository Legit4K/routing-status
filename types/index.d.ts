export type RoutingStatus = {
  /**
   * routed: a routing ID, and the effort test found another variant behind it.
   * not-routed: no ID, or one that leads to the standard model.
   * checking: an ID not tested yet; unconfirmed: its test gave no clear answer.
   */
  kind: 'routed' | 'not-routed' | 'checking' | 'unconfirmed' | 'unknown'
  /** The model id checked, normalised (no [1m] suffix). */
  model: string
  /** live: this minute's bootstrap answer; cached: ~/.claude.json, when live failed. */
  source: 'live' | 'cached'
}

/**
 * What /routing setup shows: the sign-in link with the code its page repeats; then, in
 * the terminal, the offer of a key for the web; then that key and where it goes.
 */
export type SetupView =
  | { step: 'sign-in'; url: string; code: string }
  | { step: 'offer'; name: string }
  | { step: 'keep'; line: string; name: string; domain: string; isWeb: boolean; copy?: 'done' | 'by-hand' }

declare module 'claude-code' {
  interface PluginState {
    'routing-status': { status: RoutingStatus | null; setup: Shaped<SetupView | null> }
    /** The session-cost mod's value, read only: its figure joins this mod's row. */
    'session-cost': { parts: { text: string; color?: string }[] | null }
  }
}
