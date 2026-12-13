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
/** Core lock: no button refreshes core data younger than this. Default; a host sets CORE_LOCK_H (at least 1 h). */
export const CORE_MIN_AGE_MS = 6 * 3_600_000
const CORE_LOCK_FLOOR_MS = 3_600_000
/** Row refresh button: its own minimum age per project, for every person (it ignores the core lock). */
export const ROW_MIN_AGE_MS = 15 * 60_000
/**
 * Global ceilings towards translate.wordpress.org in any 5 min, counted separately for API calls and
 * HTML pages (/locale/...). Defaults; a host sets CEILING_API_PER_5MIN and CEILING_PAGES_PER_5MIN
 * (1 to CEILING_MAX). 2026-12-13: a 429 on the 3rd page after 17 quiet hours, so pages are stricter.
 */
export const CEILING = { api: 20, page: 5, windowMs: 5 * 60_000 }
const CEILING_MAX = 20
/** Locale panels: a button does nothing for a panel younger than this. */
export const LOCALE_MIN_AGE_MS = 15 * 60_000
/** After a failed run (429, 5xx, network), no upstream request for at least this long. */
export const PAUSE_MS = 900_000
/** The pause grows with each pause in the last 24 h: 15, 30, 60, then 120 min. */
export const PAUSE_STEPS_MS = [PAUSE_MS, 2 * PAUSE_MS, 4 * PAUSE_MS, 8 * PAUSE_MS]

export function env(e: NodeJS.ProcessEnv = process.env): { port: number; host: string; dataDir: string; basePath: string; gapMs: number; autoRefresh: boolean; readOnly: boolean; nightly: UtcTime | null; publicUrl: string | null; userAgent: string; requestCounts: 'api' | 'page'; ownerIps: string[]; coreLockMs: number; ceilingApi: number; ceilingPages: number; stopMs: number } {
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
    // Core lock in hours (e.g. 4 or 1.5); never under 1 h.
    coreLockMs: coreLock(e.CORE_LOCK_H),
    // API calls and HTML pages have separate ceilings, each 1 to CEILING_MAX.
    ceilingApi: ceiling(e.CEILING_API_PER_5MIN, CEILING.api),
    ceilingPages: ceiling(e.CEILING_PAGES_PER_5MIN, CEILING.page),
    // How long an automatic stop (3 blocks in 24 h, all 429) lasts before refresh comes back on its own.
    stopMs: hours(e.STOP_HOURS, 24),
  }
}

function coreLock(v: string | undefined): number {
  return hours(v, CORE_MIN_AGE_MS / 3_600_000)
}

/** Hours from the environment, at least 1 h; empty or not a number gives the default. */
function hours(v: string | undefined, fallbackH: number): number {
  const h = Number(v)
  return v === undefined || v.trim() === '' || !Number.isFinite(h) ? fallbackH * 3_600_000 : Math.max(CORE_LOCK_FLOOR_MS, h * 3_600_000)
}

function ceiling(v: string | undefined, fallback: number): number {
  const n = Math.floor(Number(v))
  return v === undefined || v.trim() === '' || !Number.isFinite(n) ? fallback : Math.min(CEILING_MAX, Math.max(1, n))
}
