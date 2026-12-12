import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createRefresher } from '../src/refresher.ts'
import { createStore } from '../src/store.ts'
import type { HttpResult } from '../src/client.ts'

const answer = readFileSync('test/fixtures/meta-forums.json', 'utf8')
const MIN = 60_000
const T0 = 1_800_000_000_000

/** Fake upstream: `respond(path)` decides the answer; each call takes 3.5 s of fake time. */
function setup(paths: string[], respond: (path: string) => HttpResult = () => ({ ok: true, status: 200, body: answer }), gapMs?: number) {
  let t = T0
  const urls: string[] = []
  let inFlight = 0
  let maxInFlight = 0
  const get = async (url: string): Promise<HttpResult> => {
    urls.push(url)
    inFlight++
    maxInFlight = Math.max(maxInFlight, inFlight)
    await new Promise((r) => setImmediate(r))
    t += 3500
    inFlight--
    return respond(url.replace('https://translate.wordpress.org/api/projects/', '').replace(/\/(\?_=\d+)?$/, ''))
  }
  const store = createStore(join(mkdtempSync(join(tmpdir(), 'gte-ref-')), 'store.json'))
  const r = createRefresher({ get, store, projects: () => paths.map((path) => ({ path, label: path })), now: () => t, log: () => {}, gapMs })
  const fetched = () => urls.map((u) => u.replace('https://translate.wordpress.org/api/projects/', '').replace(/\/(\?_=\d+)?$/, ''))
  return { r, store, urls, fetched, clock: { get: () => t, set: (v: number) => { t = v } }, maxInFlight: () => maxInFlight }
}

test('page view fetches only stale projects, stalest first', async () => {
  const h = setup(['a', 'b', 'c'])
  h.store.saveOk('a', [], T0 - 1 * MIN)
  h.store.saveOk('c', [], T0 - 20 * MIN)
  h.r.onPageView()
  await h.r.idle()
  assert.deepEqual(h.fetched(), ['b', 'c'])
})

test('burst of page views fetches each stale project once, serially', async () => {
  const h = setup(['a', 'b', 'c', 'd'])
  for (let i = 0; i < 50; i++) h.r.onPageView()
  for (let i = 0; i < 10; i++) h.r.refreshAll()
  await new Promise((r) => setImmediate(r))
  for (let i = 0; i < 50; i++) h.r.onPageView()
  await h.r.idle()
  assert.deepEqual([...h.fetched()].sort(), ['a', 'b', 'c', 'd'])
  assert.equal(h.maxInFlight(), 1)
})

test('refreshOne jumps the queue and respects MIN_AGE', async () => {
  const h = setup(['a', 'b', 'c'])
  h.store.saveOk('a', [], T0 - 1 * MIN)
  h.store.saveOk('b', [], T0 - 3 * MIN)
  h.store.saveOk('c', [], T0 - 3 * MIN)
  assert.equal(h.r.refreshOne('a'), false, 'too fresh')
  assert.equal(h.r.refreshOne('nope'), false, 'unknown path')
  assert.equal(h.r.refreshOne('c'), true)
  await h.r.idle()
  assert.deepEqual(h.fetched(), ['c'])
  // queue b behind a fresh run, then let c... jump: page view queues nothing (all < 15 min), refreshAll queues b only
  h.clock.set(T0 + 2 * MIN)
  h.store.saveOk('a', [], T0 - 30 * MIN)
  h.r.onPageView() // queues a (30 min old)
  assert.equal(h.r.refreshOne('b'), true) // b goes to the front
  await h.r.idle()
  assert.deepEqual(h.fetched(), ['c', 'b', 'a'])
})

test('URL has a trailing slash; the cache-bust query only for buttons', async () => {
  const h = setup(['wp/dev'])
  h.r.onPageView()
  await h.r.idle()
  assert.equal(h.urls[0], 'https://translate.wordpress.org/api/projects/wp/dev/')
  h.clock.set(h.clock.get() + 3 * MIN)
  h.r.refreshOne('wp/dev')
  await h.r.idle()
  assert.match(h.urls[1], /^https:\/\/translate\.wordpress\.org\/api\/projects\/wp\/dev\/\?_=\d+$/)
})

test('429 pauses all fetches for max(15 min, Retry-After)', async () => {
  const h = setup(['a', 'b', 'c'], (p) => (p === 'b' ? { ok: false, status: 429, error: 'HTTP 429', retryAfterMs: 1_800_000 } : { ok: true, status: 200, body: answer }))
  h.r.onPageView()
  await h.r.idle()
  assert.deepEqual(h.fetched(), ['a', 'b'], 'queue dropped after the 429')
  const pausedAt = h.clock.get()
  assert.equal(h.r.state().pausedUntil, pausedAt + 1_800_000)
  assert.equal(h.store.get('a')!.sets!.length, 3, 'data of a kept')
  assert.equal(h.store.get('b')!.error, 'HTTP 429')
  h.clock.set(pausedAt + 20 * MIN)
  h.r.onPageView()
  h.r.refreshAll()
  assert.equal(h.r.refreshOne('c'), false)
  await h.r.idle()
  assert.equal(h.fetched().length, 2, 'no fetch while paused')
  h.clock.set(pausedAt + 31 * MIN)
  assert.equal(h.r.state().pausedUntil, null)
  h.r.onPageView()
  await h.r.idle()
  assert.ok(h.fetched().length > 2, 'fetches resume after the pause')
})

test('short Retry-After still pauses 15 min', async () => {
  const h = setup(['a'], () => ({ ok: false, status: 503, error: 'HTTP 503' }))
  h.r.onPageView()
  await h.r.idle()
  assert.equal(h.r.state().pausedUntil, h.clock.get() + 15 * MIN)
})

test('404 marks the row and continues', async () => {
  const h = setup(['a', 'b'], (p) => (p === 'a' ? { ok: false, status: 404, error: 'HTTP 404' } : { ok: true, status: 200, body: answer }))
  h.r.onPageView()
  await h.r.idle()
  assert.deepEqual(h.fetched(), ['a', 'b'])
  assert.equal(h.store.get('a')!.error, 'HTTP 404')
  assert.equal(h.r.state().pausedUntil, null)
})

test('state reports running and queue length', async () => {
  const h = setup(['a', 'b'])
  const idle = { running: false, queued: 0, pausedUntil: null, progress: null }
  assert.deepEqual(h.r.state(), idle)
  h.r.onPageView()
  assert.equal(h.r.state().running, true)
  await h.r.idle()
  assert.deepEqual(h.r.state(), idle)
})

test('real client + refresher: 429 with Retry-After 600 sends one request, pauses 15 min', async () => {
  const { createClient } = await import('../src/client.ts')
  let t = T0
  let calls = 0
  const fetch = (async () => {
    calls++
    return new Response('slow down', { status: 429, headers: { 'retry-after': '600' } })
  }) as unknown as typeof globalThis.fetch
  const client = createClient({ fetch, sleep: async (ms) => { t += ms }, now: () => t })
  const store = createStore(join(mkdtempSync(join(tmpdir(), 'gte-ref-')), 'store.json'))
  const r = createRefresher({ get: client.get, store, projects: () => [{ path: 'a', label: 'a' }, { path: 'b', label: 'b' }], now: () => t, log: () => {} })
  r.onPageView()
  await r.idle()
  assert.equal(calls, 1)
  assert.equal(r.state().pausedUntil, T0 + 15 * MIN)
})

test('real client + refresher: Retry-After 3600 pauses 1 h', async () => {
  const { createClient } = await import('../src/client.ts')
  let t = T0
  const fetch = (async () => new Response('', { status: 429, headers: { 'retry-after': '3600' } })) as unknown as typeof globalThis.fetch
  const client = createClient({ fetch, sleep: async (ms) => { t += ms }, now: () => t })
  const store = createStore(join(mkdtempSync(join(tmpdir(), 'gte-ref-')), 'store.json'))
  const r = createRefresher({ get: client.get, store, projects: () => [{ path: 'a', label: 'a' }], now: () => t, log: () => {} })
  r.onPageView()
  await r.idle()
  assert.equal(r.state().pausedUntil, T0 + 60 * MIN)
})

test('403 is a block: pause, and page views send nothing more', async () => {
  const h = setup(['a', 'b', 'c'], () => ({ ok: false, status: 403, error: 'HTTP 403' }))
  h.r.onPageView()
  await h.r.idle()
  assert.equal(h.fetched().length, 1)
  assert.equal(h.r.state().pausedUntil, h.clock.get() + 15 * MIN)
  for (let i = 0; i < 5; i++) { h.r.onPageView(); h.r.refreshAll() }
  await h.r.idle()
  assert.equal(h.fetched().length, 1)
})

test('HTML answer with status 200 (challenge page) pauses too', async () => {
  const h = setup(['a', 'b'], () => ({ ok: true, status: 200, body: '<html>challenge</html>' }))
  h.r.onPageView()
  await h.r.idle()
  assert.equal(h.fetched().length, 1)
  assert.notEqual(h.r.state().pausedUntil, null)
  assert.equal(h.store.get('a')!.error, 'bad answer')
})

test('a 404 row is not fetched again before its age limit', async () => {
  const h = setup(['gone', 'b'], (p) => (p === 'gone' ? { ok: false, status: 404, error: 'HTTP 404' } : { ok: true, status: 200, body: answer }))
  h.r.onPageView()
  await h.r.idle()
  assert.equal(h.fetched().length, 2)
  h.r.onPageView()
  h.r.refreshAll()
  assert.equal(h.r.refreshOne('gone'), false)
  await h.r.idle()
  assert.equal(h.fetched().length, 2, 'error time counts as the last attempt')
  h.clock.set(h.clock.get() + 16 * MIN)
  h.r.onPageView()
  await h.r.idle()
  assert.deepEqual(h.fetched().slice(2).sort(), ['b', 'gone'])
})

test('an unexpected throw does not leave the queue stuck', async () => {
  let throwOnce = true
  const h = setup(['a', 'b', 'c'])
  const store = h.store
  const orig = store.saveOk
  store.saveOk = (...args) => {
    if (throwOnce) { throwOnce = false; throw new Error('disk full') }
    return orig(...args)
  }
  h.r.onPageView()
  await h.r.idle()
  assert.deepEqual(h.r.state(), { running: false, queued: 0, pausedUntil: null, progress: null }, 'no orphaned queue items')
  h.r.onPageView()
  await h.r.idle()
  assert.ok(store.get('b')?.sets && store.get('c')?.sets, 'b and c fetched on the next page view')
})

test('page views read the upstream edge cache; refresh buttons bypass it', async () => {
  const h = setup(['a', 'b', 'c'])
  h.r.onPageView()
  await h.r.idle()
  assert.ok(h.urls.every((u) => u.endsWith('/')), h.urls.join(' '))
  h.clock.set(h.clock.get() + 3 * MIN)
  h.urls.length = 0
  h.r.refreshAll()
  await h.r.idle()
  assert.equal(h.urls.length, 3)
  assert.ok(h.urls.every((u) => /\/\?_=\d+$/.test(u)), h.urls.join(' '))
})

test('a button press upgrades a path a page view already queued', async () => {
  const h = setup(['a', 'b', 'c'])
  h.r.onPageView()
  h.r.refreshOne('c')
  h.r.refreshAll()
  await h.r.idle()
  assert.deepEqual(h.fetched(), ['c', 'a', 'b'])
  assert.ok(h.urls.every((u) => /\?_=\d+$/.test(u)), h.urls.join(' '))
})

test('the default view (no branch, or the latest 3 branches) is refreshed first, each group stalest first', async () => {
  const paths = ['wp/4.7.x', 'wp/4.7.x/admin', 'wp/6.8.x', 'wp/6.9.x', 'wp/7.0.x', 'wp/7.1.x/cc', 'wp/dev', 'meta/forums']
  const h = setup(paths)
  // Old branches are the stalest (and past their 24 h limit), so plain stalest-first would fetch them first.
  paths.forEach((p, i) => h.store.saveOk(p, [], T0 - 25 * 60 * MIN - (100 - i) * MIN))
  h.r.onPageView()
  await h.r.idle()
  assert.deepEqual(h.fetched(), ['wp/6.9.x', 'wp/7.0.x', 'wp/7.1.x/cc', 'wp/dev', 'meta/forums', 'wp/4.7.x', 'wp/4.7.x/admin', 'wp/6.8.x'])
})

test('page views and the refresh-all button refresh old branches only after 24 h; the row button after MIN_AGE', async () => {
  const paths = ['wp/4.7.x', 'wp/6.7.x/admin', 'wp/6.8.x', 'wp/6.9.x', 'wp/7.0.x', 'wp/dev']
  const h = setup(paths)
  for (const p of paths) h.store.saveOk(p, [], T0 - 60 * MIN)
  h.store.saveOk('wp/4.7.x', [], T0 - 25 * 60 * MIN)
  h.r.onPageView()
  await h.r.idle()
  assert.deepEqual(h.fetched(), ['wp/6.8.x', 'wp/6.9.x', 'wp/7.0.x', 'wp/dev', 'wp/4.7.x'], 'wp/6.7.x/admin is 1 h old: not yet')
  h.clock.set(h.clock.get() + 3 * MIN)
  h.r.refreshAll()
  await h.r.idle()
  assert.deepEqual(h.fetched().slice(5), ['wp/6.8.x', 'wp/6.9.x', 'wp/7.0.x', 'wp/dev'], 'old branch: not yet')
  assert.equal(h.r.refreshOne('wp/6.7.x/admin'), true)
  await h.r.idle()
  assert.deepEqual(h.fetched().slice(9), ['wp/6.7.x/admin'])
})

test('progress: done, total, current and queue; ETA from gap + 0.5 s, then the run average but never below the gap', async () => {
  const seen: ReturnType<ReturnType<typeof createRefresher>['state']>['progress'][] = []
  let h: ReturnType<typeof setup>
  h = setup(['a', 'b', 'c'], () => { seen.push(h.r.state().progress); return { ok: true, status: 200, body: answer } }, 9_500)
  h.r.onPageView()
  await h.r.idle()
  // The fake request takes 3.5 s (less than the gap, like the first request after a restart); `seen` is read at its end.
  assert.deepEqual(seen[0], { done: 0, total: 3, current: 'a', queue: ['b', 'c'], etaMs: 30_000 - 3500 })
  assert.deepEqual(seen[1], { done: 1, total: 3, current: 'b', queue: ['c'], etaMs: 2 * 9500 - 3500 })
  assert.equal(h.r.state().progress, null)
})

test('pending() and resume(): a run cut by a restart continues; button paths keep the cache bypass', async () => {
  const h = setup(['a', 'b', 'c', 'd'])
  h.r.onPageView()
  h.r.refreshOne('d')
  const saved = h.r.pending()
  assert.deepEqual(saved, { paths: ['d', 'a', 'b', 'c'], bust: ['d'] })
  await h.r.idle()
  const g = setup(['a', 'b', 'c', 'd'])
  g.store.saveOk('b', [], T0 - 1 * MIN) // refreshed in the meantime
  g.r.resume({ paths: [...saved.paths, 'gone'], bust: saved.bust })
  await g.r.idle()
  assert.deepEqual(g.fetched(), ['d', 'a', 'c'])
  assert.match(g.urls[0], /\?_=\d+$/)
  assert.doesNotMatch(g.urls[1], /\?_=/)
})

test('resume() sends nothing while the host is paused', async () => {
  const { createGate } = await import('../src/gate.ts')
  const gate = createGate({ name: 'h', now: () => T0, log: () => {}, saved: { pausedUntil: T0 + 10 * MIN, lastRequestAt: null, spent: [] } })
  const store = createStore(join(mkdtempSync(join(tmpdir(), 'gte-ref-')), 'store.json'))
  let calls = 0
  const r = createRefresher({ get: async () => { calls++; return { ok: true, status: 200, body: answer } }, store, projects: () => [{ path: 'a', label: 'a' }], now: () => T0, log: () => {}, gate })
  r.resume({ paths: ['a'], bust: [] })
  await r.idle()
  assert.equal(calls, 0)
})

test('refreshEverything (night run): every project older than MIN_AGE, old branches too, cache bypassed', async () => {
  const paths = ['wp/4.7.x', 'wp/6.7.x/admin', 'wp/6.8.x', 'wp/6.9.x', 'wp/7.0.x', 'wp/dev']
  const h = setup(paths)
  for (const p of paths) h.store.saveOk(p, [], T0 - 60 * MIN)
  h.store.saveOk('wp/dev', [], T0 - 1 * MIN)
  h.r.refreshEverything()
  await h.r.idle()
  assert.deepEqual(h.fetched(), ['wp/6.8.x', 'wp/6.9.x', 'wp/7.0.x', 'wp/4.7.x', 'wp/6.7.x/admin'])
  assert.ok(h.urls.every((u) => /\?_=\d+$/.test(u)), 'all bypass the edge cache')
})

test('minAgeMs (core lock): no button refreshes core data younger than it', async () => {
  const paths = ['wp/6.9.x', 'wp/dev']
  let t = T0
  const urls: string[] = []
  const store = createStore(join(mkdtempSync(join(tmpdir(), 'gte-ref-')), 'store.json'))
  const r = createRefresher({ get: async (u) => { urls.push(u); return { ok: true, status: 200, body: answer } }, store, projects: () => paths.map((path) => ({ path, label: path })), now: () => t, log: () => {}, minAgeMs: 6 * 60 * MIN })
  assert.equal(r.minAgeMs, 6 * 60 * MIN)
  store.saveOk('wp/6.9.x', [], T0 - 5 * 60 * MIN)
  store.saveOk('wp/dev', [], T0 - 7 * 60 * MIN)
  r.refreshAll()
  assert.equal(r.refreshOne('wp/6.9.x'), false, '5 h old: locked')
  r.onPageView()
  r.resume({ paths: ['wp/6.9.x'], bust: [] })
  await r.idle()
  assert.equal(urls.length, 1)
  assert.match(urls[0], /wp\/dev/)
})

test('rowMinAgeMs: the row button ignores the core lock but keeps its own minimum age', async () => {
  let t = T0
  const urls: string[] = []
  const store = createStore(join(mkdtempSync(join(tmpdir(), 'gte-ref-')), 'store.json'))
  const r = createRefresher({ get: async (u) => { urls.push(u); return { ok: true, status: 200, body: answer } }, store, projects: () => [{ path: 'a', label: 'a' }, { path: 'b', label: 'b' }], now: () => t, log: () => {}, minAgeMs: 6 * 60 * MIN, rowMinAgeMs: 15 * MIN })
  store.saveOk('a', [], T0 - 14 * MIN)
  store.saveOk('b', [], T0 - 16 * MIN)
  assert.equal(r.refreshOne('a'), false, '14 min old')
  assert.equal(r.refreshOne('b'), true, '16 min old: under the core lock, but a row press may')
  r.refreshAll()
  await r.idle()
  assert.equal(urls.length, 1)
  assert.equal(r.rowMinAgeMs, 15 * MIN)
})

test('force (owner): refreshOne and refreshAll ignore the minimum ages', async () => {
  const h = setup(['a', 'b'])
  h.store.saveOk('a', [], T0 - 1 * MIN)
  h.store.saveOk('b', [], T0 - 1 * MIN)
  assert.equal(h.r.refreshOne('a'), false, 'too fresh without force')
  assert.equal(h.r.refreshOne('a', { force: true }), true)
  await h.r.idle()
  assert.deepEqual(h.fetched(), ['a'])
  h.r.refreshAll()
  await h.r.idle()
  assert.deepEqual(h.fetched(), ['a'], 'refreshAll keeps the core lock')
  h.r.refreshAll({ force: true })
  await h.r.idle()
  assert.deepEqual([...h.fetched()].sort(), ['a', 'a', 'b'])
})

test('a 429 on a project does not move it behind the others: the next run retries it first', async () => {
  const h = setup(['a', 'b', 'c'])
  h.store.saveOk('a', [], T0 - 50 * 60 * MIN)
  h.store.saveError('a', 'HTTP 429 (no Retry-After)', T0 - 1 * MIN)
  h.store.saveOk('b', [], T0 - 20 * MIN)
  h.store.saveOk('c', [], T0 - 30 * MIN)
  h.r.onPageView()
  await h.r.idle()
  assert.deepEqual(h.fetched(), ['a', 'c', 'b'])
})

test('a project-specific error (404) still waits like a fresh project', async () => {
  const h = setup(['a', 'b'])
  h.store.saveOk('a', [], T0 - 50 * 60 * MIN)
  h.store.saveError('a', 'HTTP 404', T0 - 1 * MIN)
  h.store.saveOk('b', [], T0 - 20 * MIN)
  h.r.onPageView()
  await h.r.idle()
  assert.deepEqual(h.fetched(), ['b'])
})
