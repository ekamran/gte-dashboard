import { test } from 'node:test'
import assert from 'node:assert/strict'
import { env, userAgent } from '../src/config.ts'

test('env defaults', () => {
  assert.deepEqual(env({}), { port: 3030, host: '127.0.0.1', dataDir: './data', basePath: '/gte-dashboard', gapMs: 10_000, autoRefresh: false, readOnly: false, nightly: { h: 23, m: 18 }, publicUrl: null, userAgent: 'gte-dashboard (+github.com/emreerkan/gte-dashboard)', requestCounts: 'page', ownerIps: [], coreLockMs: 6 * 3_600_000, ceilingApi: 20, ceilingPages: 5, stopMs: 24 * 3_600_000 })
})

test('GAP_MS can slow the pace but never go below 10 s', () => {
  assert.equal(env({ GAP_MS: '15000' }).gapMs, 15_000)
  assert.equal(env({ GAP_MS: '3000' }).gapMs, 10_000)
  assert.equal(env({ GAP_MS: 'abc' }).gapMs, 10_000)
})

test('AUTO_REFRESH=1 turns on the refresh on interaction; anything else leaves it off', () => {
  assert.equal(env({ AUTO_REFRESH: '1' }).autoRefresh, true)
  for (const v of ['0', '', 'yes', 'true ']) assert.equal(env({ AUTO_REFRESH: v }).autoRefresh, false, v)
})

test('NIGHTLY_UTC sets the night run time; off or a bad value turns it off', () => {
  assert.deepEqual(env({ NIGHTLY_UTC: '02:30' }).nightly, { h: 2, m: 30 })
  for (const v of ['off', '', '25:00']) assert.equal(env({ NIGHTLY_UTC: v }).nightly, null, v)
})

test('PUBLIC_URL must be an http(s) URL', () => {
  assert.equal(env({ PUBLIC_URL: 'https://example.org/gte-dashboard' }).publicUrl, 'https://example.org/gte-dashboard')
  for (const v of ['', 'example.org', 'javascript:alert(1)', 'https://a b', 'https://x.org/"><script>']) assert.equal(env({ PUBLIC_URL: v }).publicUrl, null, v)
})

test('userAgent: the public address without the scheme, else the project page', () => {
  assert.equal(userAgent('https://ada.tools/gte-dashboard'), 'gte-dashboard (+ada.tools/gte-dashboard)', 'the current live value stays the same')
  assert.equal(userAgent('http://example.org/x/'), 'gte-dashboard (+example.org/x)')
  assert.equal(userAgent(null), 'gte-dashboard (+github.com/emreerkan/gte-dashboard)')
  assert.equal(env({ PUBLIC_URL: 'https://example.org/gte' }).userAgent, 'gte-dashboard (+example.org/gte)')
})

test('READ_ONLY=1: read-only mode, and the night run is off whatever NIGHTLY_UTC says', () => {
  const ro = env({ READ_ONLY: '1', NIGHTLY_UTC: '02:30' })
  assert.equal(ro.readOnly, true)
  assert.equal(ro.nightly, null)
  for (const v of ['0', '', 'yes']) {
    assert.equal(env({ READ_ONLY: v }).readOnly, false, v)
    assert.deepEqual(env({ READ_ONLY: v }).nightly, { h: 23, m: 18 }, v)
  }
})

test('REQUEST_COUNTS: page by default, api only when set to api', () => {
  assert.equal(env({ REQUEST_COUNTS: 'api' }).requestCounts, 'api')
  for (const v of ['', 'page', 'API', 'x']) assert.equal(env({ REQUEST_COUNTS: v }).requestCounts, 'page', v)
})

test('OWNER_IPS: a comma-separated list, blanks dropped', () => {
  assert.deepEqual(env({ OWNER_IPS: ' 192.0.2.1, 2001:db8::1 ,,' }).ownerIps, ['192.0.2.1', '2001:db8::1'])
  assert.deepEqual(env({}).ownerIps, [])
})


test('CORE_LOCK_H sets the core lock; below 1 h or not a number keeps a safe value', () => {
  assert.equal(env({ CORE_LOCK_H: '4' }).coreLockMs, 4 * 3_600_000)
  assert.equal(env({ CORE_LOCK_H: '1.5' }).coreLockMs, 1.5 * 3_600_000)
  assert.equal(env({ CORE_LOCK_H: '0' }).coreLockMs, 3_600_000, 'minimum 1 h')
  assert.equal(env({ CORE_LOCK_H: 'abc' }).coreLockMs, 6 * 3_600_000, 'bad value: default')
})

test('CEILING_API_PER_5MIN and CEILING_PAGES_PER_5MIN: 1 to 20; defaults 20 API calls and 5 pages', () => {
  assert.equal(env({ CEILING_API_PER_5MIN: '15' }).ceilingApi, 15)
  assert.equal(env({ CEILING_API_PER_5MIN: '40' }).ceilingApi, 20, 'never higher than 20')
  assert.equal(env({ CEILING_API_PER_5MIN: '0' }).ceilingApi, 1)
  assert.equal(env({ CEILING_API_PER_5MIN: 'x' }).ceilingApi, 20)
  assert.equal(env({ CEILING_PAGES_PER_5MIN: '3' }).ceilingPages, 3)
  assert.equal(env({ CEILING_PAGES_PER_5MIN: '10' }).ceilingPages, 10)
  assert.equal(env({ CEILING_PAGES_PER_5MIN: '99' }).ceilingPages, 20)
  assert.equal(env({ CEILING_PAGES_PER_5MIN: 'x' }).ceilingPages, 5)
})

test('STOP_HOURS: how long an automatic stop lasts; at least 1 h, default 24 h', () => {
  assert.equal(env({ STOP_HOURS: '12' }).stopMs, 12 * 3_600_000)
  assert.equal(env({ STOP_HOURS: '0' }).stopMs, 3_600_000)
  assert.equal(env({ STOP_HOURS: 'x' }).stopMs, 24 * 3_600_000)
})
