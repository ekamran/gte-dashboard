import { API_BASE, MAX_AGE_MS, MIN_AGE_MS, OLD_BRANCH_MAX_AGE_MS } from './config.ts'
import type { HttpResult } from './client.ts'
import { createGate, mustPause, type Gate } from './gate.ts'
import { defaultView, type Project } from './projects.ts'
import { parseAnswer } from './sets.ts'
import type { Store } from './store.ts'

export type RefresherOptions = {
  get: (url: string) => Promise<HttpResult>
  store: Store
  projects: () => Project[]
  now?: () => number
  log?: (m: string) => void
  /** Shared with other queues that talk to translate.wordpress.org. */
  gate?: Gate
  /** The client's gap between requests: the floor of the time per project in the ETA. */
  gapMs?: number
  /** No button refreshes a project younger than this (the core lock). Default MIN_AGE_MS. */
  minAgeMs?: number
  /** The row button's own minimum age (it ignores the core lock). Default minAgeMs. */
  rowMinAgeMs?: number
}

export type Progress = { done: number; total: number; current: string | null; queue: string[]; etaMs: number }

/**
 * Refreshes projects on demand through one serial queue. Whatever the page
 * traffic, only one run exists, a path is queued at most once, and after an
 * upstream failure (429, 5xx, network) nothing is fetched until the pause ends.
 */
export function createRefresher(o: RefresherOptions) {
  const now = o.now ?? Date.now
  const log = o.log ?? console.log
  const queue: string[] = []
  /** Queued paths that must bypass the upstream edge cache (a person pressed a refresh button). */
  const bust = new Set<string>()
  let current: string | null = null
  let running: Promise<void> | null = null
  /** The current run: when it started, how many projects it finished, when the last one ended. */
  let run: { started: number; done: number; lastDoneAt: number } | null = null
  const gapMs = o.gapMs ?? 10_000
  const minAge = o.minAgeMs ?? MIN_AGE_MS
  const rowMinAge = o.rowMinAgeMs ?? minAge
  const gate = o.gate ?? createGate({ name: 'refresh', now, log })
  const paused = gate.paused
  /**
   * Last attempt, successful or not: a failing project waits like a fresh one.
   * A 429 is not the project's fault (the whole host is blocked), so it does not count:
   * the project keeps its place and the next run retries it first.
   */
  const lastAttempt = (path: string): number | null => {
    const e = o.store.get(path)
    if (!e) return null
    const errorAt = e.error !== null && /^HTTP 429\b/.test(e.error) ? null : e.errorAt
    const times = [e.fetchedAt, errorAt].filter((x): x is number => x !== null)
    return times.length ? Math.max(...times) : null
  }
  const olderThan = (path: string, ms: number) => {
    const at = lastAttempt(path)
    return at === null || now() - at > ms
  }
  const isQueued = (path: string) => path === current || queue.includes(path)

  /** `oldBranchAgeMs` applies to the projects outside the default view (old release branches). */
  function enqueueStale(minAgeMs: number, oldBranchAgeMs: number, bypassCache: boolean): void {
    if (paused()) return
    const paths = o.projects().map((p) => p.path)
    const first = defaultView(paths)
    const old = paths.filter((p) => olderThan(p, first.has(p) ? minAgeMs : oldBranchAgeMs))
    if (bypassCache) for (const p of old) if (p !== current) bust.add(p)
    // The default view first (what most visitors see), then the old branches; each group stalest first.
    const stale = old
      .filter((p) => !isQueued(p))
      .sort((a, b) => Number(first.has(b)) - Number(first.has(a)) || (lastAttempt(a) ?? -Infinity) - (lastAttempt(b) ?? -Infinity))
    if (stale.length === 0) return
    queue.push(...stale)
    start()
  }

  function start(): void {
    running ??= loop()
  }

  function pause(retryAfterMs: number | undefined, status?: number): void {
    gate.pause(retryAfterMs, status)
    queue.length = 0
    bust.clear()
  }

  async function fetchOne(path: string): Promise<boolean> {
    // Without the query the edge cache may answer (TTL ~15 min): cheap for the upstream.
    const url = bust.delete(path) ? `${API_BASE}${path}/?_=${now()}` : `${API_BASE}${path}/`
    const r = await o.get(url)
    if (r.ok) {
      let sets
      try {
        sets = parseAnswer(r.body)
      } catch (err) {
        // A 200 that is not the API answer is most likely a block or challenge page.
        log(`refresh: ${path}: ${(err as Error).message}`)
        o.store.saveError(path, 'bad answer', now())
        pause(undefined)
        return false
      }
      o.store.saveOk(path, sets, now())
      return true
    }
    log(`refresh: ${path}: ${r.error}`)
    if (mustPause(r)) {
      o.store.saveError(path, r.error, now())
      pause(r.retryAfterMs, r.status)
      return false
    }
    o.store.saveError(path, `HTTP ${r.status}`, now())
    return true
  }

  async function loop(): Promise<void> {
    // Start on the next microtask, so refreshOne() calls in the same tick go first.
    await Promise.resolve()
    const started = now()
    run = { started, done: 0, lastDoneAt: started }
    let count = 0
    try {
      while (queue.length > 0 && !paused()) {
        current = queue.shift()!
        count++
        const ok = await fetchOne(current)
        run.done++
        run.lastDoneAt = now()
        if (!ok) break
        current = null
      }
    } catch (err) {
      // Drop the rest of this run; the next page view queues what is still stale.
      queue.length = 0
      bust.clear()
      log(`refresh: run failed: ${(err as Error).message}`)
    } finally {
      current = null
      running = null
      run = null
      log(`refresh: run done, ${count} project(s) in ${Math.round((now() - started) / 1000)} s`)
    }
  }

  function progress(): Progress | null {
    if (!run) return null
    const remaining = queue.length + (current ? 1 : 0)
    // Before the first project ends: the gap plus a typical answer time. After: this run's average,
    // but never below the gap (the first request after an idle time has no gap before it).
    const per = run.done > 0 ? Math.max(gapMs, (run.lastDoneAt - run.started) / run.done) : gapMs + 500
    const etaMs = Math.max(0, Math.round(remaining * per - (now() - run.lastDoneAt)))
    return { done: run.done, total: run.done + remaining, current, queue: queue.slice(), etaMs }
  }

  return {
    /** No button refreshes a project younger than this. */
    minAgeMs: minAge,
    /** The row button does nothing for a project younger than this. */
    rowMinAgeMs: rowMinAge,
    /** A person used the page: refresh projects older than MAX_AGE (old branches: OLD_BRANCH_MAX_AGE), through the edge cache. */
    onPageView(): void {
      enqueueStale(Math.max(MAX_AGE_MS, minAge), Math.max(OLD_BRANCH_MAX_AGE_MS, minAge), false)
    },
    /** Refresh-all button: projects older than minAgeMs (old branches: OLD_BRANCH_MAX_AGE), bypassing the edge cache. */
    refreshAll(o: { force?: boolean } = {}): void {
      // force (owner IP): no core lock for the default view; old branches keep their 24 h.
      enqueueStale(o.force ? -1 : minAge, Math.max(OLD_BRANCH_MAX_AGE_MS, minAge), true)
    },
    /** Night run: every project older than minAgeMs, old branches too, bypassing the edge cache. */
    refreshEverything(): void {
      enqueueStale(minAge, minAge, true)
    },
    /** Row refresh button: put one project at the front if older than rowMinAgeMs. */
    refreshOne(path: string, opts: { force?: boolean } = {}): boolean {
      if (paused() || !o.projects().some((p) => p.path === path) || !olderThan(path, opts.force ? -1 : rowMinAge)) return false
      if (path === current) return true
      bust.add(path)
      const i = queue.indexOf(path)
      if (i !== -1) queue.splice(i, 1)
      queue.unshift(path)
      start()
      return true
    },
    /** Paths still to fetch (current first) and those that bypass the cache: saved at shutdown. */
    pending(): { paths: string[]; bust: string[] } {
      const paths = [...(current ? [current] : []), ...queue]
      return { paths, bust: paths.filter((p) => bust.has(p)) }
    },
    /** After a restart: continue the saved run, minus unknown paths and those refreshed since. */
    resume(saved: { paths: string[]; bust: string[] }): void {
      if (paused()) return
      const known = new Set(o.projects().map((p) => p.path))
      const paths = saved.paths.filter((p) => known.has(p) && olderThan(p, minAge) && !isQueued(p))
      if (paths.length === 0) return
      for (const p of saved.bust) if (paths.includes(p)) bust.add(p)
      queue.push(...paths)
      start()
    },
    state(): { running: boolean; queued: number; pausedUntil: number | null; progress: Progress | null } {
      return { running: running !== null, queued: queue.length, pausedUntil: gate.pausedUntil(), progress: progress() }
    },
    async idle(): Promise<void> {
      while (running) await running
    },
  }
}

export type Refresher = ReturnType<typeof createRefresher>
