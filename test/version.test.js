import { test } from 'node:test'
import assert from 'node:assert/strict'
import { pageBuild, newRelease, checkDue, VERSION_CHECK_MS, compareVersions, missedReleases, createVersionWatcher } from '../web/src/lib/version.ts'

test('pageBuild: the entry script name of the running page, or null in dev', () => {
  assert.equal(pageBuild(['https://ada.tools/gte-dashboard/assets/index-DqS7jW5y.js']), 'index-DqS7jW5y.js')
  assert.equal(pageBuild(['http://localhost:5173/src/main.tsx', 'https://x/theme.js']), null)
})

test('newRelease: a different build on the server is a new release; same build, no build or dev page is not', () => {
  assert.deepEqual(newRelease('index-a.js', '0.8.0', { version: '0.9.0', build: 'index-b.js' }), { version: '0.9.0', bumped: true })
  // A deploy without a version bump still needs a refresh.
  assert.deepEqual(newRelease('index-a.js', '0.8.0', { version: '0.8.0', build: 'index-b.js' }), { version: '0.8.0', bumped: false })
  assert.equal(newRelease('index-a.js', '0.8.0', { version: '0.8.0', build: 'index-a.js' }), null)
  assert.equal(newRelease('index-a.js', '0.8.0', { version: null, build: null }), null)
  assert.equal(newRelease(null, '0.8.0', { version: '0.9.0', build: 'index-b.js' }), null)
})

test('checkDue: at most one check per minute, on focus or on the 10 minute timer', () => {
  assert.equal(VERSION_CHECK_MS, 10 * 60_000)
  assert.equal(checkDue(0, 30_000), false)
  assert.equal(checkDue(0, 60_000), true)
})

test('compareVersions: SemVer order, numeric per part', () => {
  assert.ok(compareVersions('0.10.0', '0.9.0') > 0)
  assert.ok(compareVersions('0.9.0', '0.10.0') < 0)
  assert.equal(compareVersions('1.2.3', '1.2.3'), 0)
  assert.ok(compareVersions('1.0.0', '0.99.99') > 0)
})

test('missedReleases: only the releases newer than this tab, newest first', () => {
  const rel = (version) => ({ version, date: '2026-12-11', sections: [] })
  const all = [rel('0.10.0'), rel('0.9.0'), rel('0.8.0')]
  assert.deepEqual(missedReleases('0.8.0', all).map((r) => r.version), ['0.10.0', '0.9.0'])
  assert.deepEqual(missedReleases('0.10.0', all), [])
  assert.deepEqual(missedReleases('0.8.0', undefined), [])
})

const rel = (version) => ({ version, date: '2026-12-12', sections: [{ title: 'Fixed', items: ['x'] }] })

test('watcher: a second deploy after the notice updates it, with every missed release', async () => {
  let t = 0
  const answers = [
    { version: '0.11.1', build: 'index-b.js', changes: [rel('0.11.1'), rel('0.11.0')] },
    { version: '0.12.0', build: 'index-c.js', changes: [rel('0.12.0'), rel('0.11.1'), rel('0.11.0')] },
  ]
  const seen = []
  const w = createVersionWatcher({ own: 'index-a.js', ownVersion: '0.11.0', fetch: async () => answers.shift(), now: () => t, onChange: (n) => seen.push(n) })
  await w.check()
  t += 60_000
  await w.check()
  assert.equal(seen.length, 2)
  assert.deepEqual(seen[1].version, '0.12.0')
  assert.deepEqual(seen[1].missed.map((r) => r.version), ['0.12.0', '0.11.1'])
})

test('watcher: the same build again does not call onChange; checks closer than 1 min are skipped', async () => {
  let t = 0
  let calls = 0
  const seen = []
  const w = createVersionWatcher({ own: 'index-a.js', ownVersion: '0.11.0', fetch: async () => { calls++; return { version: '0.11.1', build: 'index-b.js', changes: [rel('0.11.1')] } }, now: () => t, onChange: (n) => seen.push(n) })
  await w.check()
  await w.check()
  t += 60_000
  await w.check()
  assert.equal(calls, 2)
  assert.equal(seen.length, 1)
})

test('watcher: a failed request is retried at the next check', async () => {
  let t = 0
  let fail = true
  const seen = []
  const w = createVersionWatcher({ own: 'index-a.js', ownVersion: '0.11.0', fetch: async () => { if (fail) throw new Error('offline'); return { version: '0.11.1', build: 'index-b.js' } }, now: () => t, onChange: (n) => seen.push(n) })
  await w.check()
  fail = false
  t += 60_000
  await w.check()
  assert.equal(seen.length, 1)
})
