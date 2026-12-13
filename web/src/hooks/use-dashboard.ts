import { useCallback, useEffect, useRef, useState } from 'react'
import { api, type Source } from '@/lib/api'
import { activePause, autoPanels, doneFor, recentFrom, removeRecent, visitRecent, hiddenFor, latestOnly, pruneDone, setDone, startLocale, toggleDone, toggleHidden, viewDue, type DoneMap, type HiddenMap, type Tab } from '@/lib/logic'
import type { Extras, LocaleInfo, Order, Status } from '@/lib/types'

export type View = 'overview' | 'core' | 'requests' | 'plugins' | 'themes' | 'top' | 'links'
export const VIEWS: View[] = ['overview', 'core', 'requests', 'plugins', 'themes', 'top', 'links']
const TABS: Tab[] = ['work', 'review', 'translate', 'all']

const POLL_MS = 10_000
const PANEL_POLL_MS = 3_000
/** Same as the server's MAX_AGE: core data younger than this is not refreshed anyway. */
const VIEW_EVERY_MS = 900_000
const INTERACTIONS = ['pointermove', 'pointerdown', 'keydown', 'wheel', 'scroll', 'touchstart'] as const

/** The last locale this browser used. Storage can be off (private mode), so every access may fail. */
const LOCALE_KEY = 'gte-dashboard:locale'
const storedLocale = {
  get(): string | null { try { return localStorage.getItem(LOCALE_KEY) } catch { return null } },
  set(v: string): void { try { localStorage.setItem(LOCALE_KEY, v) } catch { /* not kept */ } },
  clear(v: string): void { try { if (localStorage.getItem(LOCALE_KEY) === v) localStorage.removeItem(LOCALE_KEY) } catch { /* nothing to clear */ } },
  forget(): void { try { localStorage.removeItem(LOCALE_KEY) } catch { /* nothing to forget */ } },
}

/** The person's hidden projects per locale (their personal list); this browser only. */
const HIDDEN_KEY = 'gte-dashboard:hidden'
function readHidden(): unknown {
  try { return JSON.parse(localStorage.getItem(HIDDEN_KEY) ?? 'null') } catch { return null }
}
/** Requests the person marked done, per locale; this browser only. */
const DONE_KEY = 'gte-dashboard:done'
function readDone(): unknown {
  try { return JSON.parse(localStorage.getItem(DONE_KEY) ?? 'null') } catch { return null }
}
function writeDone(v: DoneMap): void {
  try { localStorage.setItem(DONE_KEY, JSON.stringify(v)) } catch { /* not kept */ }
}
/** Recent locales (chips for a quick switch); this browser only. */
const RECENT_KEY = 'gte-dashboard:recent'
function readRecent(): unknown {
  try { return JSON.parse(localStorage.getItem(RECENT_KEY) ?? 'null') } catch { return null }
}
function writeRecent(v: unknown): void {
  try { localStorage.setItem(RECENT_KEY, JSON.stringify(v)) } catch { /* not kept */ }
}
function writeHidden(v: HiddenMap): void {
  try { localStorage.setItem(HIDDEN_KEY, JSON.stringify(v)) } catch { /* not kept */ }
}

export type UiState = { locale: string | null; view: View; tab: Tab; branches: 'latest' | 'all'; order: Order }

function readUrl(): UiState {
  const p = new URLSearchParams(location.search)
  const view = p.get('view') as View
  const tab = p.get('tab') as Tab
  return {
    locale: startLocale(location.search, storedLocale.get()),
    view: VIEWS.includes(view) ? view : 'overview',
    tab: TABS.includes(tab) ? tab : 'work',
    branches: p.get('branches') === 'all' ? 'all' : 'latest',
    order: p.get('order') === 'oldest' ? 'oldest' : 'most',
  }
}

function writeUrl(s: UiState): void {
  const p = new URLSearchParams()
  if (s.locale) p.set('locale', s.locale)
  if (s.view !== 'overview') p.set('view', s.view)
  if (s.tab !== 'work') p.set('tab', s.tab)
  if (s.branches !== 'latest') p.set('branches', s.branches)
  if (s.order !== 'most') p.set('order', s.order)
  const qs = p.toString().replace(/%2F/g, '/')
  history.replaceState(null, '', qs ? `?${qs}` : location.pathname)
}

/**
 * All page state and server traffic. Core data and locale panels refresh when a person presses
 * a refresh button. If the server has AUTO_REFRESH on, old core data also refreshes after a
 * person interacts with the page (once per 15 min).
 */
export function useDashboard() {
  const [ui, setUi] = useState<UiState>(readUrl)
  const [locales, setLocales] = useState<LocaleInfo[]>([])
  const [status, setStatus] = useState<Status | null>(null)
  const [extras, setExtras] = useState<Extras | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [skew, setSkew] = useState(0)
  const [hiddenAll, setHiddenAll] = useState<unknown>(readHidden)
  const [doneAll, setDoneAll] = useState<unknown>(readDone)
  const [recentStored, setRecentStored] = useState<unknown>(readRecent)
  const [, setTick] = useState(0)

  const statusReq = useRef(latestOnly())
  const extrasReq = useRef(latestOnly())
  const statusTimer = useRef<number | undefined>(undefined)
  const extrasTimer = useRef<number | undefined>(undefined)
  const lastView = useRef<number | null>(null)
  const localeRef = useRef(ui.locale)
  /** From the server (AUTO_REFRESH); off until the first status answer says otherwise. */
  const autoRefresh = useRef(false)
  /** A person has interacted with the page (crawlers and untouched tabs never refresh a panel by themselves). */
  const [interacted, setInteracted] = useState(false)
  /** Automatic panel refreshes already tried: `locale|source` -> time. */
  const autoTried = useRef(new Map<string, Map<string, number>>())
  localeRef.current = ui.locale

  // Opened without ?locale= but with a stored locale: show it in the URL too.
  useEffect(() => { writeUrl(ui) }, [])

  useEffect(() => { if (ui.locale) storedLocale.set(ui.locale) }, [ui.locale])

  const update = useCallback((patch: Partial<UiState>) => {
    setUi((prev) => {
      const next = { ...prev, ...patch }
      writeUrl(next)
      return next
    })
  }, [])

  /** The logo: forget the last locale and show the start page (locale picker), with a clean URL. */
  const goHome = useCallback(() => {
    storedLocale.forget()
    const start: UiState = { locale: null, view: 'overview', tab: 'work', branches: 'latest', order: 'most' }
    writeUrl(start)
    setUi(start)
  }, [])

  const loadLocales = useCallback(async () => {
    try {
      const r = await api.locales()
      if (r.body) setLocales(r.body)
    } catch {
      setError('The dashboard server does not answer. Try again later.')
    }
  }, [])

  const loadStatus = useCallback(async () => {
    window.clearTimeout(statusTimer.current)
    const key = localeRef.current
    if (!key) return
    const token = statusReq.current.next()
    try {
      const r = await api.status(key)
      if (!statusReq.current.isCurrent(token)) return
      if (r.status === 404) {
        storedLocale.clear(key)
        setStatus(null)
        setError(`No translation sets found for locale "${key}". Choose a locale from the list.`)
        return
      }
      if (!r.body) {
        setError(`The dashboard server answered HTTP ${r.status}.`)
        statusTimer.current = window.setTimeout(loadStatus, POLL_MS * 3)
        return
      }
      setError(null)
      setStatus(r.body)
      setSkew(r.body.now - Date.now())
      if (r.body.refreshing) statusTimer.current = window.setTimeout(loadStatus, POLL_MS)
    } catch {
      if (!statusReq.current.isCurrent(token)) return
      setError('The dashboard server does not answer. Try again later.')
      statusTimer.current = window.setTimeout(loadStatus, POLL_MS * 3)
    }
  }, [])

  const loadExtras = useCallback(async () => {
    window.clearTimeout(extrasTimer.current)
    const key = localeRef.current
    if (!key) return
    const token = extrasReq.current.next()
    try {
      const r = await api.extras(key)
      if (!extrasReq.current.isCurrent(token)) return
      setExtras(r.body)
      if (r.body && anyPending(r.body)) extrasTimer.current = window.setTimeout(loadExtras, PANEL_POLL_MS)
    } catch {
      /* the status request reports server errors */
    }
  }, [])

  // Locale change: reset and load.
  useEffect(() => {
    setStatus(null)
    setExtras(null)
    setError(null)
    void loadStatus()
    void loadExtras()
  }, [ui.locale, loadStatus, loadExtras])

  useEffect(() => {
    void loadLocales()
  }, [loadLocales])

  // The locale list fills while the very first run on an empty server brings data.
  useEffect(() => {
    if (status && locales.length === 0) void loadLocales()
  }, [status, locales.length, loadLocales])

  useEffect(() => {
    autoRefresh.current = status?.autoRefresh ?? false
  }, [status?.autoRefresh])

  // Core data (only with AUTO_REFRESH): refresh old data after a person interacts (crawlers never trigger it).
  useEffect(() => {
    const onInteraction = () => {
      setInteracted(true)
      const t = Date.now()
      if (!autoRefresh.current || document.hidden || !viewDue(lastView.current, t, VIEW_EVERY_MS)) return
      lastView.current = t
      api.view().then(() => { statusTimer.current = window.setTimeout(loadStatus, 1000) }, () => {})
    }
    for (const e of INTERACTIONS) window.addEventListener(e, onInteraction, { passive: true, capture: true })
    const onVisible = () => { if (!document.hidden) { void loadStatus(); void loadExtras() } }
    document.addEventListener('visibilitychange', onVisible)
    // Keep the ages current between polls.
    const tick = window.setInterval(() => setTick((n) => n + 1), 30_000)
    return () => {
      for (const e of INTERACTIONS) window.removeEventListener(e, onInteraction, { capture: true })
      document.removeEventListener('visibilitychange', onVisible)
      window.clearInterval(tick)
    }
  }, [loadStatus, loadExtras])

  // One translate.wordpress.org pause for every button. A pause seen by one poll reloads the
  // other, and both reload when it ends (no poll runs while nothing is loading).
  // Read-only mode: no refresh at all, so a pause left over from before does not matter.
  const readOnly = Boolean(status?.readOnly || extras?.readOnly)
  const stoppedAt = status?.stoppedAt ?? extras?.stoppedAt ?? null
  const resumeAt = status?.resumeAt ?? extras?.resumeAt ?? null
  const pausedUntil = readOnly ? null : activePause(status?.pausedUntil, extras?.pausedUntil, Date.now() + skew)
  useEffect(() => { if (status?.pausedUntil) void loadExtras() }, [status?.pausedUntil, loadExtras])
  useEffect(() => { if (extras?.pausedUntil) void loadStatus() }, [extras?.pausedUntil, loadStatus])
  useEffect(() => {
    if (!pausedUntil) return
    const id = window.setTimeout(() => { void loadStatus(); void loadExtras() }, Math.max(0, pausedUntil - (Date.now() + skew)) + 1000)
    return () => window.clearTimeout(id)
  }, [pausedUntil, skew, loadStatus, loadExtras])

  // Another tab changed the list.
  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key === HIDDEN_KEY) setHiddenAll(readHidden())
      if (e.key === DONE_KEY) setDoneAll(readDone())
      if (e.key === RECENT_KEY) setRecentStored(readRecent())
    }
    window.addEventListener('storage', onStorage)
    return () => window.removeEventListener('storage', onStorage)
  }, [])

  const toggleProject = useCallback((path: string) => {
    const key = localeRef.current
    if (!key) return
    setHiddenAll((prev: unknown) => {
      const next = toggleHidden(prev, key, path)
      writeHidden(next)
      return next
    })
  }, [])

  /** The × on a recent locale chip. */
  const removeRecentLocale = useCallback((key: string) => {
    const next = removeRecent(recentFrom(readRecent()), key)
    writeRecent(next)
    setRecentStored(next)
  }, [])

  // A visit to an existing locale adds its chip (or updates its time; the chips never move).
  const known = locales.some((l) => l.key === ui.locale)
  useEffect(() => {
    if (!ui.locale || !known) return
    const next = visitRecent(recentFrom(readRecent()), ui.locale, Date.now())
    writeRecent(next)
    // The visit is written to localStorage (outside React); the state only mirrors it, once per locale change.
    // eslint-disable-next-line react/set-state-in-effect
    setRecentStored(next)
  }, [ui.locale, known])

  /** Mark an open request done for this locale, or back to waiting. */
  const toggleRequest = useCallback((link: string, comments: number) => {
    const key = localeRef.current
    if (!key) return
    const next = toggleDone(readDone(), key, link, comments, Date.now())
    writeDone(next)
    setDoneAll(next)
  }, [])

  /** Mark several open requests done, or back to waiting. */
  const setRequestsDone = useCallback((items: { link: string; comments: number }[], done: boolean) => {
    const key = localeRef.current
    if (!key || items.length === 0) return
    const next = setDone(readDone(), key, items, done, Date.now())
    writeDone(next)
    setDoneAll(next)
  }, [])

  // A resolved request leaves the feed: forget its mark (only after a load without an error).
  // Keyed on the link list only: a locale change keeps the old list until `extras` is reset, so it never prunes the new locale with the old feed.
  const openLinks = extras?.requests?.error ? null : extras?.requests?.data?.map((r) => r.link) ?? null
  const openKey = openLinks?.join('\n') ?? null
  useEffect(() => {
    const key = localeRef.current
    if (!key || openKey === null) return
    const stored = readDone()
    const next = pruneDone(stored, key, openKey === '' ? [] : openKey.split('\n'))
    if (next === stored) return
    writeDone(next as DoneMap)
    setDoneAll(next)
  }, [openKey])

  // The open view's old panels refresh by themselves (Plugins, Themes, Top 500), once a person uses the page.
  useEffect(() => {
    const key = ui.locale
    if (!key || !interacted || readOnly || document.hidden || !extras) return
    let tried = autoTried.current.get(key)
    if (!tried) autoTried.current.set(key, (tried = new Map()))
    const t = Date.now() + skew
    const due = autoPanels(ui.view, ui.order, { ...extras, pausedUntil }, t, tried)
    if (due.length === 0) return
    for (const s of due) tried.set(s, t)
    void Promise.all(due.map((s) => api.refreshPanel(key, s as Source).catch(() => undefined))).then(() => loadExtras())
  }, [ui.locale, ui.view, ui.order, interacted, readOnly, extras, pausedUntil, skew, loadExtras])

  const refreshPanel = useCallback(async (source: Source) => {
    const key = localeRef.current
    if (!key) return
    await api.refreshPanel(key, source)
    void loadExtras()
  }, [loadExtras])

  const refreshLocale = useCallback(async () => {
    const key = localeRef.current
    if (!key) return
    await api.refreshLocale(key)
    void loadExtras()
  }, [loadExtras])

  const refreshAll = useCallback(async () => {
    await api.refreshAll()
    statusTimer.current = window.setTimeout(loadStatus, 1000)
  }, [loadStatus])

  const refreshProject = useCallback(async (path: string) => {
    await api.refreshProject(path)
    // The answer changes this IP's row limit: show it at once, then the queue a bit later.
    void loadStatus()
    statusTimer.current = window.setTimeout(loadStatus, 4000)
  }, [loadStatus])

  const hidden = ui.locale ? hiddenFor(hiddenAll, ui.locale) : []
  const done = ui.locale ? doneFor(doneAll, ui.locale) : {}
  // Locales not loaded yet: keep every stored key, so nothing blinks out at start.
  const recent = recentFrom(recentStored, locales.length ? locales.map((l) => l.key) : undefined).map((x) => x.key)

  /** Load the locale data again now (Developer mode changed what the server sends). */
  const reload = useCallback(() => { void loadStatus(); void loadExtras() }, [loadStatus, loadExtras])
  return { reload, ui, update, goHome, locales, status, extras, error, pausedUntil, readOnly, stoppedAt, resumeAt, hidden, toggleProject, done, toggleRequest, setRequestsDone, recent, removeRecentLocale, now: () => Date.now() + skew, refreshPanel, refreshLocale, refreshAll, refreshProject }
}

function anyPending(x: Extras): boolean {
  const panels = [x.requests, x.waiting.plugins.most, x.waiting.plugins.oldest, x.waiting.themes.most, x.waiting.themes.oldest, x.top.plugins, x.top.themes]
  return panels.some((p) => p?.pending)
}

export type Dashboard = ReturnType<typeof useDashboard>
