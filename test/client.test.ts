import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createClient } from '../src/client.ts'

type Call = { url: string; headers: Record<string, string>; start: number }

/** Fake clock, sleep and fetch. `responses` is consumed in order; a string means "throw". */
function harness(responses: (Response | string)[], userAgent?: string) {
  let t = 0
  const sleeps: number[] = []
  const calls: Call[] = []
  let inFlight = 0
  let maxInFlight = 0
  const fetch = (async (url: string, init?: RequestInit) => {
    calls.push({ url, headers: Object.fromEntries(new Headers(init?.headers).entries()), start: t })
    inFlight++
    maxInFlight = Math.max(maxInFlight, inFlight)
    await Promise.resolve()
    t += 100 // each request takes 100 ms of fake time
    inFlight--
    const r = responses.shift()
    if (r === undefined) throw new Error('no more responses')
    if (typeof r === 'string') throw new Error(r)
    return r
  }) as unknown as typeof globalThis.fetch
  const sleep = async (ms: number) => { sleeps.push(ms); t += ms }
  const client = createClient({ fetch, sleep, now: () => t }, { userAgent })
  return { client, sleeps, calls, maxInFlight: () => maxInFlight }
}

const ok = () => new Response('{"translation_sets":[]}', { status: 200 })
const status = (s: number, headers: Record<string, string> = {}) => new Response('x', { status: s, headers })

test('sends the User-Agent and no Origin', async () => {
  const h = harness([ok()])
  const r = await h.client.get('https://example.test/a/')
  assert.equal(r.ok, true)
  assert.equal(h.calls[0].headers['user-agent'], 'gte-dashboard (+github.com/emreerkan/gte-dashboard)', 'default: the project page')
  assert.equal('origin' in h.calls[0].headers, false)
})

test('sends the User-Agent of the instance', async () => {
  const h = harness([ok()], 'gte-dashboard (+example.org/gte)')
  await h.client.get('https://example.test/a/')
  assert.equal(h.calls[0].headers['user-agent'], 'gte-dashboard (+example.org/gte)')
})

test('keeps 10 s between end and next start, never concurrent', async () => {
  const h = harness([ok(), ok(), ok()])
  await Promise.all([h.client.get('u1'), h.client.get('u2'), h.client.get('u3')])
  assert.equal(h.maxInFlight(), 1)
  // first ends at 100, second starts at >= 10100; second ends at 10200, third starts at >= 20200
  assert.ok(h.calls[1].start >= 10_100, `second started at ${h.calls[1].start}`)
  assert.ok(h.calls[2].start >= 20_200, `third started at ${h.calls[2].start}`)
})

test('retries 5xx with 10/30/90 s then gives up', async () => {
  const h = harness([status(503), status(503), status(503), status(503)])
  const r = await h.client.get('u')
  assert.equal(h.calls.length, 4)
  assert.equal(r.ok, false)
  assert.equal(r.ok === false && r.status, 503)
  for (const ms of [10_000, 30_000, 90_000]) assert.ok(h.sleeps.includes(ms), `sleeps ${h.sleeps}`)
})

test('honors Retry-After on 5xx, capped at 5 min', async () => {
  const h = harness([status(503, { 'retry-after': '600' }), ok()])
  const r = await h.client.get('u')
  assert.equal(r.ok, true)
  assert.ok(h.sleeps.includes(300_000), `sleeps ${h.sleeps}`)
})

test('429 is not retried and returns the full Retry-After', async () => {
  // The refresher pauses for max(15 min, Retry-After); retrying here would
  // send requests before the time upstream asked for.
  const h = harness([status(429, { 'retry-after': '3600' }), ok()])
  const r = await h.client.get('u')
  assert.equal(h.calls.length, 1)
  assert.equal(r.ok, false)
  assert.equal(r.ok === false && r.status, 429)
  assert.equal(r.ok === false && r.retryAfterMs, 3_600_000)
  assert.equal(r.ok === false && r.error, 'HTTP 429 (Retry-After 3600 s)')
})

test('429 without Retry-After says so', async () => {
  const h = harness([status(429)])
  const r = await h.client.get('u')
  assert.equal(r.ok === false && r.error, 'HTTP 429 (no Retry-After)')
})

test('404 and 301 are not retried', async () => {
  const h = harness([status(404), status(301, { location: 'https://example.test/a/' })])
  const a = await h.client.get('u1')
  const b = await h.client.get('u2')
  assert.equal(h.calls.length, 2)
  assert.equal(a.ok === false && a.status, 404)
  assert.equal(b.ok === false && b.status, 301)
})

test('circuit breaker after 5 network failures', async () => {
  const h = harness(['boom', 'boom', 'boom', 'boom', 'boom'])
  const r1 = await h.client.get('u1') // 4 attempts, 4 failures
  const r2 = await h.client.get('u2') // 1 more failure -> breaker
  assert.equal(h.calls.length, 5)
  assert.equal(r1.ok, false)
  assert.equal(r2.ok === false && r2.breaker, true)
})

test('breaker resets after it is reported, so a later call can try again', async () => {
  // The caller (refresher) owns the long pause; the client must not stay dead forever.
  const h = harness(['boom', 'boom', 'boom', 'boom', 'boom', ok()])
  await h.client.get('u1')
  const r2 = await h.client.get('u2')
  assert.equal(r2.ok === false && r2.breaker, true)
  const r3 = await h.client.get('u3')
  assert.equal(h.calls.length, 6)
  assert.equal(r3.ok, true)
})

test('gapMs option slows the pace', async () => {
  let t = 0
  const starts: number[] = []
  const fetch = (async () => { starts.push(t); t += 100; return new Response('{}', { status: 200 }) }) as unknown as typeof globalThis.fetch
  const client = createClient({ fetch, sleep: async (ms) => { t += ms }, now: () => t }, { gapMs: 10_000 })
  await client.get('a')
  await client.get('b')
  assert.ok(starts[1] >= 10_100, `second start ${starts[1]}`)
})

test('the gap also holds across a restart: lastRequestAt from saved state; each request end is reported', async () => {
  let t = 50_000
  const sleeps: number[] = []
  const ends: number[] = []
  const fetch = (async () => { t += 100; return ok() }) as unknown as typeof globalThis.fetch
  const client = createClient({ fetch, sleep: async (ms) => { sleeps.push(ms); t += ms }, now: () => t }, { lastRequestAt: 42_000, onRequestEnd: (at) => ends.push(at) })
  await client.get('https://example.test/a/')
  assert.deepEqual(sleeps, [2000], 'GAP_MS 10000 counted from the request before the restart')
  assert.deepEqual(ends, [52_100])
})

test('a 429 logs the traffic before it: pages and API calls in the last 5, 15 and 60 min', async () => {
  let t = 0
  const lines: string[] = []
  const answers = [ok(), ok(), ok(), status(429)]
  const fetch = (async () => { t += 100; return answers.shift()! }) as unknown as typeof globalThis.fetch
  const client = createClient({ fetch, sleep: async (ms) => { t += ms }, now: () => t }, { name: 'translate.wordpress.org', log: (m) => lines.push(m) })
  await client.get('https://translate.wordpress.org/api/projects/wp/dev/')
  t += 11 * 60_000 // this one falls out of the 5 min window
  await client.get('https://translate.wordpress.org/locale/tr/default/wp-plugins/')
  await client.get('https://translate.wordpress.org/api/projects/meta/forums/')
  const r = await client.get('https://translate.wordpress.org/locale/tr/default/stats/plugins/')
  assert.equal(r.status, 429)
  assert.equal(!r.ok && r.error, 'HTTP 429 (no Retry-After)', 'the row error stays short')
  assert.deepEqual(lines, ['translate.wordpress.org: 429 on a page; sent in the last 5 min: 2 pages, 1 API call; last 15 min: 2 pages, 2 API calls; last 60 min: 2 pages, 2 API calls'])
})

test('ceiling: at most N API calls in the window; the next one waits for room', async () => {
  let t = 0
  const starts: number[] = []
  const fetch = (async () => { starts.push(t); return new Response('{}', { status: 200 }) }) as unknown as typeof globalThis.fetch
  const client = createClient({ fetch, sleep: async (ms) => { t += ms }, now: () => t }, { gapMs: 10_000, ceiling: { api: 3, page: 3, windowMs: 60_000 } })
  for (let i = 0; i < 4; i++) await client.get('https://example.test/api/x/')
  assert.deepEqual(starts.slice(0, 3), [0, 10_000, 20_000])
  assert.equal(starts[3], 60_000, 'the 4th waits until the 1st leaves the window')
})

test('ceiling: API calls and HTML pages are counted separately', async () => {
  let t = 0
  const starts: [string, number][] = []
  const fetch = (async (url: string) => { starts.push([url.includes('/api/') ? 'api' : 'page', t]); return new Response('{}', { status: 200 }) }) as unknown as typeof globalThis.fetch
  const client = createClient({ fetch, sleep: async (ms) => { t += ms }, now: () => t }, { gapMs: 10_000, ceiling: { api: 5, page: 2, windowMs: 60_000 } })
  await client.get('https://example.test/locale/tr/a/')
  await client.get('https://example.test/locale/tr/b/')
  await client.get('https://example.test/api/x/')
  await client.get('https://example.test/api/y/')
  assert.deepEqual(starts, [['page', 0], ['page', 10_000], ['api', 20_000], ['api', 30_000]], 'two pages do not use the API room')
  await client.get('https://example.test/locale/tr/c/')
  assert.deepEqual(starts[4], ['page', 60_000], 'the 3rd page waits until the 1st page leaves the window')
})
