import { PAUSE_STEPS_MS } from './config.ts'

const HOUR = 3_600_000
const DAY = 24 * HOUR

/** What a gate keeps across restarts. */
/** `strikes` is missing in state saved before the stepped pause. */
export type GateState = { pausedUntil: number | null; lastRequestAt: number | null; spent: number[]; strikes?: number[] }

export type GateOptions = {
  name: string
  now?: () => number
  log?: (m: string) => void
  /** The state saved before the last restart (null or invalid: start clean). */
  saved?: GateState | null
  /** Called on every change; `urgent` (a new pause) means "write it now", not on the next debounce. */
  save?: (s: GateState, urgent: boolean) => void
  /** Called when a pause comes from a block status (429, 403, …): the automatic stop counts them. */
  onBlock?: (status: number) => void
}

const isNum = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x)

/**
 * State for one upstream host, shared by every queue that talks to it:
 * - the pause: after a block (429, 403, …), 5xx after retries or a network failure, nothing
 *   is sent to the host for max(step, Retry-After). The step grows with each pause in the
 *   last 24 h (PAUSE_STEPS_MS: 15, 30, 60, then 120 min), so a host that keeps limiting us
 *   gets longer and longer breaks; a quiet day starts again at the first step;
 * - the time of the last request, so the client's gap also holds across a restart;
 * - the extras budget (request times in the last hour).
 * All three survive a restart through `saved` / `save`, so a deploy never resets a wait.
 */
export function createGate(o: GateOptions) {
  const now = o.now ?? Date.now
  const log = o.log ?? console.log
  const saved = o.saved
  let until: number | null = isNum(saved?.pausedUntil) ? saved.pausedUntil : null
  let last: number | null = isNum(saved?.lastRequestAt) ? saved.lastRequestAt : null
  let spent: number[] = Array.isArray(saved?.spent) ? saved.spent.filter(isNum).sort((a, b) => a - b) : []
  /** Start times of the pauses in the last 24 h. */
  let strikes: number[] = Array.isArray(saved?.strikes) ? saved.strikes.filter(isNum).sort((a, b) => a - b) : []
  const prune = () => {
    while (spent.length > 0 && spent[0] <= now() - HOUR) spent.shift()
    while (strikes.length > 0 && strikes[0] <= now() - DAY) strikes.shift()
  }
  const state = (): GateState => {
    prune()
    return { pausedUntil: until, lastRequestAt: last, spent: spent.slice(), strikes: strikes.slice() }
  }
  const save = (urgent: boolean) => o.save?.(state(), urgent)
  return {
    paused: (): boolean => until !== null && now() < until,
    pausedUntil: (): number | null => (until !== null && now() < until ? until : null),
    /** `status`: the HTTP status that caused the pause, if any. */
    pause(retryAfterMs?: number, status?: number): void {
      prune()
      const step = PAUSE_STEPS_MS[Math.min(strikes.length, PAUSE_STEPS_MS.length - 1)]
      strikes.push(now())
      until = now() + Math.max(step, retryAfterMs ?? 0)
      log(`${o.name}: paused until ${new Date(until).toISOString()} (pause ${strikes.length} in 24 h)`)
      save(true)
      if (status !== undefined && BLOCKED.has(status)) o.onBlock?.(status)
    },
    lastRequestAt: (): number | null => last,
    /** A request to the host ended at `at`. */
    noteRequest(at: number): void {
      last = at
      save(false)
    },
    /** Counts one extras request against the hourly budget. */
    spend(): void {
      spent.push(now())
      save(false)
    },
    spentLastHour(): number {
      prune()
      return spent.length
    },
    /** When the hourly count drops below `limit`; null while it is below already. */
    roomAt(limit: number): number | null {
      prune()
      return spent.length < limit ? null : spent[spent.length - limit] + HOUR
    },
    state,
  }
}

export type Gate = ReturnType<typeof createGate>

/** Statuses that mean "stop asking" for the whole client, not for one URL. */
export const BLOCKED = new Set([401, 403, 407, 429, 451])

/** True when a failed result must pause the host (not only mark one source as failed). */
export const mustPause = (r: { status?: number; breaker?: boolean }): boolean =>
  Boolean(r.breaker) || r.status === undefined || BLOCKED.has(r.status) || r.status >= 500
