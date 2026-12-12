import { parseUtcTime, type UtcTime } from './nightly.ts'

/**
 * Upstream identity: who runs this instance, for the wordpress.org admins. The public address
 * (PUBLIC_URL, without the scheme), else the project page. Never send an Origin header: the
 * API varies its edge cache on it.
 */
export function userAgent(publicUrl: string | null): string {
  const where = publicUrl ? publicUrl.replace(/^https?:\/\//, '').replace(/\/+$/, '') : 'github.com/emreerkan/gte-dashboard'
  return `gte-dashboard (+${where})`
}
export const USER_AGENT = userAgent(null)
export const API_BASE = 'https://translate.wordpress.org/api/projects/'
export const SITE_BASE = 'https://translate.wordpress.org/projects/'

/** Politeness budget towards translate.wordpress.org. */
/** Default and minimum gap. From a datacenter IP, 3 s gave a 429 at request 8; 10 s ran 156 without one. */
export const GAP_MS = 10_000
export const TIMEOUT_MS = 15_000
export const BACKOFF_MS = [10_000, 30_000, 90_000]
export const ATTEMPTS = 4
export const RETRY_AFTER_CAP_MS = 300_000
export const MAX_NETWORK_FAILURES = 5

/** On page open, refresh projects older than this (the upstream edge cache TTL). */
export const MAX_AGE_MS = 900_000
/** On page open, old release branches (outside the default view) wait this long: they rarely change. */
export const OLD_BRANCH_MAX_AGE_MS = 86_400_000
/** Refresh buttons refresh projects older than this. */
export const MIN_AGE_MS = 120_000
/** Core lock: no button refreshes core data younger than this (owner: 6 h on 2026-12-04, 4 h on 2026-12-08, 6 h on 2026-12-12). */
export const CORE_MIN_AGE_MS = 6 * 3_600_000
/** Row refresh button: its own minimum age per project, for every person (it ignores the core lock). */
export const ROW_MIN_AGE_MS = 15 * 60_000
/** Global ceiling towards translate.wordpress.org: at most this many requests in 5 min. */
export const CEILING = { count: 25, windowMs: 5 * 60_000 }
/** Locale panels: a button does nothing for a panel younger than this. */
export const LOCALE_MIN_AGE_MS = 15 * 60_000
/** After a failed run (429, 5xx, network), no upstream request for at least this long. */
export const PAUSE_MS = 900_000
/** The pause grows with each pause in the last 24 h: 15, 30, 60, then 120 min. */
export const PAUSE_STEPS_MS = [PAUSE_MS, 2 * PAUSE_MS, 4 * PAUSE_MS, 8 * PAUSE_MS]

export function env(e: NodeJS.ProcessEnv = process.env): { port: number; host: string; dataDir: string; basePath: string; gapMs: number; autoRefresh: boolean; readOnly: boolean; nightly: UtcTime | null; publicUrl: string | null; userAgent: string; requestCounts: 'api' | 'page'; ownerIps: string[] } {
  const basePath = (e.BASE_PATH ?? '/gte-dashboard').replace(/\/+$/, '')
  // The public address (e.g. https://example.org/gte-dashboard): share preview image, User-Agent.
  // `1`: serve the saved data only. No request goes to wordpress.org, and the night run is off.
  const readOnly = e.READ_ONLY === '1'
  const publicUrl = /^https?:\/\/[^\s"'<>]+$/.test(e.PUBLIC_URL ?? '') ? e.PUBLIC_URL! : null
  return {
    port: Number(e.PORT ?? 3030),
    host: e.HOST ?? '127.0.0.1',
    dataDir: e.DATA_DIR ?? './data',
    basePath,
    // A host can be slower than the default pace, never faster.
    gapMs: Math.max(GAP_MS, Number(e.GAP_MS) || 0),
    // Off (owner, 2026-12-02): core data refreshes only with the buttons. `1` refreshes old data on interaction again.
    autoRefresh: e.AUTO_REFRESH === '1',
    readOnly,
    // Night run time in UTC (HH:MM); `off` turns it off.
    nightly: readOnly ? null : parseUtcTime(e.NIGHTLY_UTC ?? '23:18'),
    publicUrl,
    userAgent: userAgent(publicUrl),
    // Requests panel counts: `page` (default) reads 1 locale page per plugin (HTML); `api` makes 4 API calls per plugin.
    requestCounts: e.REQUEST_COUNTS === 'api' ? 'api' : 'page',
    // Client IPs (comma-separated) that skip the row limit and every minimum age with dev mode on (the page's Developer mode toggle).
    ownerIps: (e.OWNER_IPS ?? '').split(',').map((x) => x.trim()).filter(Boolean),
  }
}
