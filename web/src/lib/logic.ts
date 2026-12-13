// Pure helpers for the dashboard page. No DOM, no React; tested in test/logic.test.js.

export type Tab = 'work' | 'review' | 'translate' | 'all'
export type SortKey = 'work' | 'label' | 'percent' | 'waiting' | 'untranslated' | 'fuzzy' | 'age'
export type RowLike = {
  path: string
  label: string
  state: 'ok' | 'no-set' | 'loading' | 'error'
  percent: number | null
  waiting: number | null
  untranslated: number | null
  fuzzy: number | null
  fetchedAt: number | null
  needsReview: boolean
  needsTranslation: boolean
}
export type ProjectRef = { type: 'plugins' | 'themes'; slug: string }

const hasData = (row: RowLike) => row.state === 'ok'

export function filterRows<R extends RowLike>(rows: R[], tab: Tab): R[] {
  switch (tab) {
    case 'review': return rows.filter((r) => r.needsReview)
    case 'translate': return rows.filter((r) => r.needsTranslation)
    case 'all': return rows.slice()
    default: return rows.filter((r) => r.needsReview || r.needsTranslation)
  }
}

export function countTabs(rows: RowLike[]): Record<Tab, number> {
  return {
    work: filterRows(rows, 'work').length,
    review: filterRows(rows, 'review').length,
    translate: filterRows(rows, 'translate').length,
    all: rows.length,
  }
}

const VALUE: Record<'percent' | 'waiting' | 'untranslated' | 'fuzzy' | 'age', (r: RowLike) => number> = {
  percent: (r) => r.percent ?? 0,
  waiting: (r) => r.waiting ?? 0,
  untranslated: (r) => r.untranslated ?? 0,
  fuzzy: (r) => r.fuzzy ?? 0,
  // Larger age = older = smaller fetchedAt.
  age: (r) => (r.fetchedAt === null ? Infinity : -r.fetchedAt),
}

/**
 * Returns a sorted copy. Rows without data (no-set, loading, error) always go
 * last. Key 'work': waiting desc, then untranslated + fuzzy desc, then label.
 */
export function sortRows<R extends RowLike>(rows: R[], key: SortKey, dir: 'asc' | 'desc'): R[] {
  const sign = dir === 'asc' ? 1 : -1
  const byLabel = (a: RowLike, b: RowLike) => a.label.localeCompare(b.label, 'en')
  const cmp = key === 'work'
    ? (a: RowLike, b: RowLike) => sign * ((a.waiting! - b.waiting!) || ((a.untranslated! + a.fuzzy!) - (b.untranslated! + b.fuzzy!))) || byLabel(a, b)
    : key === 'label'
      ? (a: RowLike, b: RowLike) => sign * byLabel(a, b)
      : (a: RowLike, b: RowLike) => sign * (VALUE[key](a) - VALUE[key](b)) || byLabel(a, b)
  const withData = rows.filter(hasData).sort(cmp)
  const rest = rows.filter((r) => !hasData(r)).sort(byLabel)
  return [...withData, ...rest]
}

/** Remaining time of a refresh run, in whole minutes. */
export function formatEta(ms: number): string {
  if (ms < 60_000) return 'less than 1 min left'
  return `about ${Math.ceil(ms / 60_000)} min left`
}

export function formatAge(ms: number): string {
  if (ms < 60_000) return 'now'
  if (ms < 3_600_000) return `${Math.floor(ms / 60_000)}m`
  if (ms < 86_400_000) return `${Math.floor(ms / 3_600_000)}h`
  return `${Math.floor(ms / 86_400_000)}d`
}

export function localeFromSearch(search: string): string | null {
  const v = new URLSearchParams(search).get('locale')
  return v ? v : null
}

const LOCALE_SLUG = /^[a-z0-9-]{1,30}(\/[a-z0-9-]{1,30})?$/i

/** The locale to open with: the one in the URL, else the last one this browser used. */
export function startLocale(search: string, stored: string | null): string | null {
  return localeFromSearch(search) ?? (stored && LOCALE_SLUG.test(stored) ? stored : null)
}

/** 'wp/7.1.x/admin' -> '7.1.x'; null for wp/dev and non-core paths. */
export function branchOf(path: string): string | null {
  const m = /^wp\/(\d+\.\d+\.x)(\/|$)/.exec(path)
  return m ? m[1] : null
}

const versionParts = (b: string) => b.split('.').slice(0, 2).map(Number)

/** The n highest branches among the paths, newest first. */
export function latestBranches(paths: string[], n = 3): string[] {
  const set = new Set(paths.map(branchOf).filter((b): b is string => b !== null))
  return [...set]
    .sort((a, b) => {
      const [a1, a2] = versionParts(a)
      const [b1, b2] = versionParts(b)
      return b1 - a1 || b2 - a2
    })
    .slice(0, n)
}

export function applyBranchFilter<R extends { path: string }>(rows: R[], mode: 'latest' | 'all', latest: string[]): R[] {
  if (mode === 'all') return rows.slice()
  return rows.filter((r) => {
    const b = branchOf(r.path)
    return b === null || latest.includes(b)
  })
}

/** Tags requests so a late answer to an older request can be dropped. */
export function latestOnly() {
  let seq = 0
  return {
    next: () => ++seq,
    isCurrent: (token: number) => token === seq,
  }
}

/** Text for rows whose status is unknown (loading or failed first fetch), or null. */
export function unknownNote(rows: RowLike[]): string | null {
  const n = rows.filter((r) => r.state === 'loading' || r.state === 'error').length
  if (n === 0) return null
  return n === 1 ? '1 project has no data yet; it may also need work.' : `${n} projects have no data yet; they may also need work.`
}

/** True when an interaction should ask the server to refresh old data (first time, then once per `everyMs`). */
export function viewDue(last: number | null, now: number, everyMs: number): boolean {
  return last === null || now - last >= everyMs
}

const T = 'https://translate.wordpress.org'
const MAKE = 'https://make.wordpress.org/polyglots'
const setPath = (key: string) => (key.includes('/') ? key : `${key}/default`)

/** Locale links for the shortcut bar. `wpLocale` is null when unknown. */
export function shortcuts(key: string, wpLocale: string | null): { label: string; href: string }[] {
  const base = `${T}/locale/${setPath(key)}/`
  const list = [{ label: 'All projects', href: base }]
  if (wpLocale) list.push({ label: 'Open requests', href: `${MAKE}/tag/${wpLocale}/?resolved=unresolved` })
  list.push(
    { label: 'Plugins waiting', href: `${base}wp-plugins/?filter=strings-waiting-and-fuzzy` },
    { label: 'Themes waiting', href: `${base}wp-themes/?filter=strings-waiting-and-fuzzy` },
    { label: 'Top 500 plugins', href: `${base}stats/plugins/` },
    { label: 'Top 500 themes', href: `${base}stats/themes/` },
    { label: 'Discussions', href: `${base}discussions/` },
    { label: 'Glossary', href: `${base}glossary/` },
    { label: 'Consistency', href: `${T}/consistency/?set=${encodeURIComponent(setPath(key))}` },
  )
  if (wpLocale) list.push({ label: 'Locale team', href: `${MAKE}/teams/?locale=${wpLocale}` })
  return list
}

/** The locale's page of one plugin or theme. */
export function projectLink(key: string, p: ProjectRef): string {
  return `${T}/locale/${setPath(key)}/wp-${p.type}/${p.slug}/`
}

/** Locale tags of a request without the viewer's own. */
export function otherLocales(locales: string[], wpLocale: string | null): string[] {
  return locales.filter((l) => l !== wpLocale)
}

/** Core data older than this is marked old (the server's MAX_AGE). */
export const CORE_MAX_AGE_MS = 900_000

/** A lock length as words: "2 minutes", "1 hour", "6 hours". */
export function durationText(ms: number): string {
  const n = ms < 3_600_000 ? Math.round(ms / 60_000) : Math.round(ms / 3_600_000)
  const unit = ms < 3_600_000 ? 'minute' : 'hour'
  return `${n} ${unit}${n === 1 ? '' : 's'}`
}

/**
 * The core lock: no button refreshes a project younger than `minAgeMs`. The Refresh core data
 * button opens when the oldest project of the default view is older; `until` is when that happens.
 */
export function coreLock(rows: { path: string; fetchedAt: number | null }[], minAgeMs: number | null | undefined, now: number): { locked: boolean; until: number | null } {
  if (!minAgeMs) return { locked: false, until: null }
  const view = applyBranchFilter(rows, 'latest', latestBranches(rows.map((r) => r.path)))
  if (view.some((r) => r.fetchedAt === null)) return { locked: false, until: null }
  const oldest = coreOldest(rows)
  if (oldest === null || now - oldest > minAgeMs) return { locked: false, until: null }
  return { locked: true, until: oldest + minAgeMs }
}

export type RowLimit = { used: number; max: number; nextAt: number | null; pending: number }

/** Row refresh buttons of this IP: closed while a wait runs, after the last press of a series, or with `max` in the queue. */
export function rowLimitState(l: RowLimit | null | undefined, now: number): { locked: boolean; text: string | null } {
  if (!l) return { locked: false, text: null }
  const left = l.nextAt !== null && l.nextAt > now ? l.nextAt - now : 0
  const secs = Math.ceil(left / 1000)
  const clock = `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')}`
  if (l.pending >= l.max) return { locked: true, text: `${l.pending} of your requests are in the queue · the buttons open again when one is done` }
  if (l.used >= l.max) return { locked: left > 0, text: left > 0 ? `You used ${l.used} of ${l.max} row refreshes · the buttons open again in ${clock}` : null }
  if (l.used === 0) return { locked: false, text: null }
  return { locked: left > 0, text: `Your row refreshes: ${l.used} of ${l.max}${left > 0 ? ` · next in ${clock}` : ''}` }
}

/** Oldest fetch time in the default view; old release branches refresh only once a day. */
export function coreOldest(rows: { path: string; fetchedAt: number | null }[]): number | null {
  const t = applyBranchFilter(rows, 'latest', latestBranches(rows.map((r) => r.path)))
    .map((r) => r.fetchedAt)
    .filter((x): x is number => x !== null)
  return t.length ? Math.min(...t) : null
}

/** A person's hidden projects per locale key, kept in this browser only. */
export type HiddenMap = Record<string, string[]>

/** The hidden paths of one locale; stored data in a bad shape gives none. */
export function hiddenFor(stored: unknown, key: string): string[] {
  if (!stored || typeof stored !== 'object' || Array.isArray(stored)) return []
  const v = (stored as Record<string, unknown>)[key]
  return Array.isArray(v) ? v.filter((p): p is string => typeof p === 'string') : []
}

/** Hide a shown path or show a hidden one, for one locale; a locale with nothing hidden is dropped. */
export function toggleHidden(stored: unknown, key: string, path: string): HiddenMap {
  const base: HiddenMap = stored && typeof stored === 'object' && !Array.isArray(stored) ? { ...(stored as HiddenMap) } : {}
  const now = hiddenFor(base, key)
  const next = now.includes(path) ? now.filter((p) => p !== path) : [...now, path].sort()
  if (next.length) base[key] = next
  else delete base[key]
  return base
}

type PanelLike = { fetchedAt: number | null; maxAge: number; pending: boolean }
type ExtrasLike = {
  /** The server's EXTRAS min age; older servers do not send it. */
  minAgeMs?: number
  requests: PanelLike | null
  waiting: Record<'plugins' | 'themes', Record<'most' | 'oldest', PanelLike>>
  top: Record<'plugins' | 'themes', PanelLike>
  pausedUntil: number | null
}
/** The server skips panels younger than this (EXTRAS_MIN_AGE). */
const PANEL_MIN_AGE_MS = 120_000

/** The page tries an automatic refresh of one panel at most this often (the server's own limit is the same). */
export const AUTO_PANEL_EVERY_MS = 15 * 60_000

/**
 * Panels of the open view to refresh by themselves: Plugins and Themes (the shown order), Top 500
 * (both), Requests (the feed only: the plugin counts cost up to 8 more requests, so they stay on the
 * button). Only panels older than the server's min age, not loading, not paused, each tried at most
 * once per AUTO_PANEL_EVERY_MS (`tried`: source -> time). The overview stays manual: it shows every panel.
 */
export function autoPanels(view: string, order: 'most' | 'oldest', x: ExtrasLike | null, now: number, tried: Map<string, number>): string[] {
  if (!x || x.pausedUntil) return []
  const candidates: [string, PanelLike][] =
    view === 'plugins' || view === 'themes' ? [[`waiting:${view}:${order}`, x.waiting[view][order]]]
    : view === 'top' ? [['stats:plugins', x.top.plugins], ['stats:themes', x.top.themes]]
    : view === 'requests' && x.requests ? [['requests:feed', x.requests]]
    : []
  // Older than the server's min age (what a button press also needs); older servers: the Old age.
  return candidates
    .filter(([, p]) => !p.pending && (p.fetchedAt === null || now - p.fetchedAt > (x.minAgeMs ?? p.maxAge)))
    .filter(([source]) => { const t = tried.get(source); return t === undefined || now - t > AUTO_PANEL_EVERY_MS })
    .map(([source]) => source)
}

/** State of the "Refresh locale data" button: every locale panel in one press. */
export function localeRefresh(x: ExtrasLike | null, now: number): { pending: boolean; disabled: boolean; old: boolean; why: string } {
  if (!x) return { pending: false, disabled: true, old: false, why: 'Loading…' }
  const panels = [x.requests, x.waiting.plugins.most, x.waiting.plugins.oldest, x.waiting.themes.most, x.waiting.themes.oldest, x.top.plugins, x.top.themes]
    .filter((p): p is PanelLike => p !== null)
  const pending = panels.some((p) => p.pending)
  const old = panels.some((p) => p.fetchedAt === null || now - p.fetchedAt > p.maxAge)
  const minAge = x.minAgeMs ?? PANEL_MIN_AGE_MS
  const due = panels.some((p) => p.fetchedAt === null || now - p.fetchedAt > minAge)
  if (pending) return { pending, disabled: true, old, why: 'Loading…' }
  if (x.pausedUntil) return { pending, disabled: true, old, why: 'translate.wordpress.org asked us to slow down' }
  if (!due) return { pending, disabled: true, old, why: `Updated less than ${durationText(minAge)} ago` }
  return { pending, disabled: false, old, why: 'Load requests, plugins, themes and top 500 for this locale' }
}

/** The line under "Refresh locale data" while this locale has pages in the shared queue. */
export function queueText(q: { ahead: number; etaMs: number } | null | undefined): string | null {
  if (!q) return null
  const eta = formatEta(q.etaMs)
  return q.ahead === 0 ? `Loading · ${eta}` : `Queued · ${q.ahead} request${q.ahead === 1 ? '' : 's'} ahead · ${eta}`
}

/**
 * The core status and the locale panels report the same translate.wordpress.org pause, but
 * each is polled on its own. The page uses the later one for every button; past ones are none.
 */
export function activePause(a: number | null | undefined, b: number | null | undefined, now: number): number | null {
  const until = Math.max(a ?? 0, b ?? 0)
  return until > now ? until : null
}

/** A request marked done in this browser: when, and its comment count then. */
export type DoneMark = { at: number; comments: number }
/** Locale key -> request link -> mark. */
export type DoneMap = Record<string, Record<string, DoneMark>>

const isMark = (v: unknown): v is DoneMark =>
  !!v && typeof v === 'object' && typeof (v as DoneMark).at === 'number' && typeof (v as DoneMark).comments === 'number'

export function doneFor(stored: unknown, key: string): Record<string, DoneMark> {
  if (!stored || typeof stored !== 'object' || Array.isArray(stored)) return {}
  const v = (stored as Record<string, unknown>)[key]
  if (!v || typeof v !== 'object' || Array.isArray(v)) return {}
  return Object.fromEntries(Object.entries(v).filter(([, m]) => isMark(m))) as Record<string, DoneMark>
}

const baseMap = (stored: unknown): DoneMap => (stored && typeof stored === 'object' && !Array.isArray(stored) ? { ...(stored as DoneMap) } : {})

/** Mark a request done (with its comment count now), or undo the mark; a locale with nothing done is dropped. */
export function toggleDone(stored: unknown, key: string, link: string, comments: number, now: number): DoneMap {
  const base = baseMap(stored)
  const marks = doneFor(base, key)
  if (link in marks) delete marks[link]
  else marks[link] = { at: now, comments }
  if (Object.keys(marks).length) base[key] = marks
  else delete base[key]
  return base
}

/** Drop the marks of requests that are no longer open (resolved); the same object when nothing changes. */
export function pruneDone<T>(stored: T, key: string, open: string[]): T | DoneMap {
  const marks = doneFor(stored, key)
  const keep = new Set(open)
  const gone = Object.keys(marks).filter((l) => !keep.has(l))
  if (gone.length === 0) return stored
  const base = baseMap(stored)
  for (const l of gone) delete marks[l]
  if (Object.keys(marks).length) base[key] = marks
  else delete base[key]
  return base
}

/** Waiting requests first, in feed order; then done ones, each with the replies since it was marked. */
export function splitRequests<R extends { link: string; comments: number }>(reqs: R[], marks: Record<string, DoneMark>) {
  return {
    waiting: reqs.filter((r) => !marks[r.link]),
    done: reqs.filter((r) => marks[r.link]).map((r) => ({ ...r, newReplies: Math.max(0, r.comments - marks[r.link].comments) })),
  }
}

/** Mark several requests done (a mark keeps its first time and comment count) or waiting. */
export function setDone(stored: unknown, key: string, items: { link: string; comments: number }[], done: boolean, now: number): DoneMap {
  const base = baseMap(stored)
  const marks = doneFor(base, key)
  for (const it of items) {
    if (!done) delete marks[it.link]
    else if (!marks[it.link]) marks[it.link] = { at: now, comments: it.comments }
  }
  if (Object.keys(marks).length) base[key] = marks
  else delete base[key]
  return base
}

/** The header checkbox of a list: all, none, or some of its ids are selected. */
export function selectionState(ids: string[], selected: ReadonlySet<string>): boolean | 'indeterminate' {
  const n = ids.filter((id) => selected.has(id)).length
  return n === 0 ? false : n === ids.length ? true : 'indeterminate'
}

/** Gap between tabs of "Open selected". */
export const OPEN_INTERVAL_MS = 500

/**
 * Opens one tab per URL, with a pause between them. A browser allows one pop-up per click, so
 * every tab after the first needs pop-ups allowed for the site; `open` returns null for a blocked one.
 */
export async function openTabs(
  urls: string[],
  o: { open: (url: string) => unknown; sleep: (ms: number) => Promise<void>; intervalMs?: number; cancelled?: () => boolean; onProgress?: (done: number, total: number) => void },
): Promise<{ opened: number; blocked: number; cancelled: boolean; left: string[] }> {
  let opened = 0
  let blocked = 0
  /** Not opened: blocked, or not reached after a cancel. */
  const left: string[] = []
  for (let i = 0; i < urls.length; i++) {
    if (i > 0) {
      if (o.cancelled?.()) return { opened, blocked, cancelled: true, left: [...left, ...urls.slice(i)] }
      await o.sleep(o.intervalMs ?? OPEN_INTERVAL_MS)
      if (o.cancelled?.()) return { opened, blocked, cancelled: true, left: [...left, ...urls.slice(i)] }
    }
    if (o.open(urls[i])) opened++
    else {
      blocked++
      left.push(urls[i])
    }
    o.onProgress?.(i + 1, urls.length)
  }
  return { opened, blocked, cancelled: false, left }
}

/** At most this many tabs per press of "Open selected"; the rest stay selected for the next press. */
export const OPEN_MAX = 25

/** The project path of a plugin or theme, as in the API: `wp-plugins/akismet`. */
export const projectPath = (p: ProjectRef): string => `wp-${p.type}/${p.slug}`

/** "Copy names": one name per line, in list order, without blanks or duplicates. */
export function namesText(names: (string | null | undefined)[]): string {
  return [...new Set(names.filter((n): n is string => Boolean(n)))].join('\n')
}

/** "(n)" after an action label while rows are selected. */
export const countLabel = (n: number) => (n ? ` (${n})` : '')

/** Shift-click: the shown rows from the last clicked row (the anchor) to this one, either direction. */
export function rangeIds(ids: string[], anchor: string | null, id: string): string[] {
  const a = anchor === null ? -1 : ids.indexOf(anchor)
  const b = ids.indexOf(id)
  if (a < 0 || b < 0) return [id]
  return ids.slice(Math.min(a, b), Math.max(a, b) + 1)
}

/** A panel blocks its rows while it loads, so nobody clicks a list that is about to change. Requests block only while the list loads: the plugin counts after it can take minutes. */
export function panelBlocked(p: { pending: boolean; listPending?: boolean } | null): boolean {
  if (!p) return false
  return p.listPending ?? p.pending
}

export type PanelRef =
  | { kind: 'core' }
  | { kind: 'requests'; wpLocale: string | null }
  | { kind: 'waiting'; type: 'plugins' | 'themes'; order: 'most' | 'oldest' }
  | { kind: 'top'; type: 'plugins' | 'themes' }

const ORDER_FILTER = { most: 'strings-waiting-and-fuzzy', oldest: 'strings-waiting-and-fuzzy-by-modified-date-asc' } as const

/** The page a panel shows data from, for its header link. Null: no such page (no request tag). */
export function panelSource(key: string, p: PanelRef): string | null {
  const base = `${T}/locale/${setPath(key)}/`
  switch (p.kind) {
    case 'core': return base
    case 'requests': return p.wpLocale ? `${MAKE}/tag/${p.wpLocale}/?resolved=unresolved` : null
    case 'waiting': return `${base}wp-${p.type}/?filter=${ORDER_FILTER[p.order]}`
    case 'top': return `${base}stats/${p.type}/`
  }
}

/** Recent locales: at most this many chips. */
export const RECENT_MAX = 5
export type RecentEntry = { key: string; at: number }

/** The stored recent locales, cleaned: valid entries, no repeats, at most RECENT_MAX; with `known`, only existing locales. */
export function recentFrom(stored: unknown, known?: string[]): RecentEntry[] {
  if (!Array.isArray(stored)) return []
  const ok = known ? new Set(known) : null
  const out: RecentEntry[] = []
  for (const e of stored) {
    if (!e || typeof e !== 'object') continue
    const { key, at } = e as { key?: unknown; at?: unknown }
    if (typeof key !== 'string' || !key || typeof at !== 'number' || out.some((x) => x.key === key) || (ok && !ok.has(key))) continue
    out.push({ key, at })
  }
  return out.slice(0, RECENT_MAX)
}

/**
 * A visit. A known locale keeps its place (only its time changes), so the chips never move;
 * a new one goes at the end, or, when full, into the place of the least recently used one.
 */
export function visitRecent(list: RecentEntry[], key: string, now: number): RecentEntry[] {
  if (list.some((x) => x.key === key)) return list.map((x) => (x.key === key ? { key, at: now } : x))
  if (list.length < RECENT_MAX) return [...list, { key, at: now }]
  const oldest = list.reduce((m, x, i) => (x.at < list[m].at ? i : m), 0)
  return list.map((x, i) => (i === oldest ? { key, at: now } : x))
}

export const removeRecent = (list: RecentEntry[], key: string): RecentEntry[] => list.filter((x) => x.key !== key)

/** The description of a plugin or theme list: which of its pages the table shows (Most first follows up to 5). */
export function queueScope(p: { pages?: number | null; loaded?: number | null; pending: boolean } | null, type: 'plugins' | 'themes', order: 'most' | 'oldest'): string {
  const list = `the locale's ${type} list on translate.wordpress.org`
  const pages = p?.pages ?? null
  if (pages === null) return `The locale's ${type} list on translate.wordpress.org.`
  if (pages <= 1) return `The locale's ${type} list on translate.wordpress.org (1 page).`
  const loaded = p?.loaded ?? 1
  if (loaded >= pages) return `All ${pages} pages of ${list}.`
  const shown = loaded === 1 ? `Page 1 of ${pages} of ${list}.` : `Pages 1-${loaded} of ${pages} of ${list}.`
  if (order === 'oldest') return `${shown} Oldest first reads only page 1; Most first reads up to 5 pages.`
  if (pages > 5) return `${shown} Up to 5 pages are read in full.`
  return p?.pending ? `${shown} Loading the next page…` : shown
}

/** The stop banner: when refresh comes back. `at` formats the time for the reader (local time). */
export function resumeText(resumeAt: number | null, now: number, at: (t: number) => string): string {
  if (resumeAt === null) return 'The maintainer will check it before refresh comes back.'
  if (resumeAt <= now) return 'Refresh comes back on its own in a moment.'
  return `Refresh comes back on its own at ${at(resumeAt)}, in about ${durationText(resumeAt - now)}.`
}
