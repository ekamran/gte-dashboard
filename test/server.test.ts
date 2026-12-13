import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { AddressInfo } from 'node:net'
import { buildId, createServer, withPublicUrl } from '../src/server.ts'
import { createStore } from '../src/store.ts'
import { parseAnswer } from '../src/sets.ts'
import type { Refresher } from '../src/refresher.ts'
import type { Extras } from '../src/extras.ts'

const publicDir = mkdtempSync(join(tmpdir(), 'gte-public-'))
// A Vite build: index.html plus content-hashed files under assets/.
mkdirSync(join(publicDir, 'assets'))
writeFileSync(join(publicDir, 'index.html'), '<script type="module" src="./assets/index-AbC123.js"></script>')
writeFileSync(join(publicDir, 'assets', 'index-AbC123.js'), 'console.log(1)')
writeFileSync(join(publicDir, 'assets', 'index-AbC123.css'), 'body{}')
writeFileSync(join(publicDir, 'favicon.svg'), '<svg/>')
const store = createStore(join(mkdtempSync(join(tmpdir(), 'gte-srv-')), 'store.json'))
store.saveOk('wp/dev', parseAnswer(readFileSync('test/fixtures/wp-dev.json', 'utf8')), Date.now())

const calls: string[] = []
const refresher = {
  onPageView: () => { calls.push('view') },
  refreshAll: (o?: { force?: boolean }) => { calls.push(o?.force ? 'all!' : 'all') },
  refreshOne: (p: string, o?: { force?: boolean }) => { calls.push(`one${o?.force ? '!' : ''}:${p}`); return true },
  state: () => ({ running: false, queued: 0, pausedUntil: null, progress: null }),
  idle: async () => {},
} as Refresher
const extras = {
  refresh: (k: string, src: string, o?: { force?: boolean }) => { calls.push(`extras${o?.force ? '!' : ''}:${k}:${src}`); return k === 'it' ? 'queued' : 'unknown' },
  refreshLocale: (k: string, o?: { force?: boolean }) => { calls.push(`extras-all${o?.force ? '!' : ''}:${k}`); return k === 'it' ? 'queued' : 'unknown' },
  view: (k: string) => (k === 'it' ? { requests: null, minAgeMs: 900_000 } : null),
  idle: async () => {},
} as unknown as Extras

const active: string[] = []
const server = createServer({ basePath: '/gte-dashboard', publicDir, projects: () => [{ path: 'wp/dev', label: 'WordPress (dev)' }], store, refresher, extras, version: '1.2.3', changes: [{ version: '1.2.3', date: '2026-12-11', sections: [{ title: 'Added', items: ['X.'] }] }], onActivity: (k) => { active.push(k) } })
await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
const port = (server.address() as AddressInfo).port
after(() => server.close())

/** Raw request: the path is sent exactly as given (fetch would normalize `..`). */
function req(method: string, path: string, p = port): Promise<{ status: number; headers: http.IncomingHttpHeaders; body: string }> {
  return new Promise((resolve, reject) => {
    const r = http.request({ host: '127.0.0.1', port: p, method, path }, (res) => {
      let body = ''
      res.on('data', (c) => (body += c))
      res.on('end', () => resolve({ status: res.statusCode!, headers: res.headers, body }))
    })
    r.on('error', reject)
    r.end()
  })
}

test('status reads data only: no upstream refresh', async () => {
  calls.length = 0
  const r = await req('GET', '/gte-dashboard/api/status?locale=it')
  assert.equal(r.status, 200)
  assert.equal(r.headers['cache-control'], 'no-store')
  assert.match(String(r.headers['content-type']), /application\/json/)
  assert.deepEqual(calls, [])
  const j = JSON.parse(r.body)
  assert.equal(j.locale.key, 'it')
  assert.equal(j.rows[0].waiting, 103)
})

test('GET /api/version: the release version and the build ID of the served page, never cached', async () => {
  const r = await req('GET', '/gte-dashboard/api/version')
  assert.equal(r.status, 200)
  assert.equal(r.headers['cache-control'], 'no-store')
  assert.deepEqual(JSON.parse(r.body), { version: '1.2.3', build: 'index-AbC123.js', changes: [{ version: '1.2.3', date: '2026-12-11', sections: [{ title: 'Added', items: ['X.'] }] }] })
})

test('buildId: the content-hashed entry script of index.html, or null', () => {
  assert.equal(buildId('<script type="module" crossorigin src="./assets/index-DqS7jW5y.js"></script>'), 'index-DqS7jW5y.js')
  assert.equal(buildId('<script type="module" src="/src/main.tsx"></script>'), null)
})

test('unknown locale and path give 404 JSON', async () => {
  for (const [m, p] of [['GET', '/gte-dashboard/api/status?locale=%3Cscript%3E'], ['GET', '/gte-dashboard/api/status?locale=xx'], ['GET', '/gte-dashboard/api/status'], ['POST', '/gte-dashboard/api/refresh?path=..%2Fetc'], ['POST', '/gte-dashboard/api/refresh?path=wp%2Fnope']]) {
    const r = await req(m, p)
    assert.equal(r.status, 404, `${m} ${p}`)
    assert.match(String(r.headers['content-type']), /application\/json/)
    assert.ok(!r.body.includes('<script>'), r.body)
  }
})

test('refresh endpoints', async () => {
  calls.length = 0
  const a = await req('POST', '/gte-dashboard/api/refresh')
  const b = await req('POST', '/gte-dashboard/api/refresh?path=wp%2Fdev')
  assert.equal(a.status, 202)
  assert.equal(b.status, 202)
  assert.deepEqual(JSON.parse(b.body), { queued: true, rowLimit: null })
  assert.deepEqual(calls, ['all', 'one:wp/dev'])
  assert.equal((await req('GET', '/gte-dashboard/api/refresh')).status, 404)
})

test('auto refresh off (default): POST /api/view refreshes nothing; status says so', async () => {
  calls.length = 0
  const r = await req('POST', '/gte-dashboard/api/view')
  assert.equal(r.status, 202)
  assert.deepEqual(JSON.parse(r.body), { queued: false })
  assert.deepEqual(calls, [])
  assert.equal(JSON.parse((await req('GET', '/gte-dashboard/api/status?locale=it')).body).autoRefresh, false)
})

test('auto refresh on: POST /api/view starts the page-view refresh; GET does not', async () => {
  const on = createServer({ basePath: '/gte-dashboard', publicDir, projects: () => [{ path: 'wp/dev', label: 'WordPress (dev)' }], store, refresher, extras, autoRefresh: true })
  await new Promise<void>((r) => on.listen(0, '127.0.0.1', r))
  const p = (on.address() as AddressInfo).port
  try {
    calls.length = 0
    const r = await req('POST', '/gte-dashboard/api/view', p)
    assert.equal(r.status, 202)
    assert.equal(r.headers['cache-control'], 'no-store')
    assert.deepEqual(calls, ['view'])
    assert.equal((await req('GET', '/gte-dashboard/api/view', p)).status, 404)
    assert.deepEqual(calls, ['view'])
    calls.length = 0
    assert.equal((await req('POST', '/gte-dashboard/api/view?locale=it', p)).status, 202)
    assert.deepEqual(calls, ['view'], 'a page view never refreshes the locale panels')
    assert.equal(JSON.parse((await req('GET', '/gte-dashboard/api/status?locale=it', p)).body).autoRefresh, true)
  } finally {
    on.close()
  }
})

test('read-only: every refresh endpoint refuses with 503 and starts nothing; the reads say read-only', async () => {
  const ro = createServer({ basePath: '/gte-dashboard', publicDir, projects: () => [{ path: 'wp/dev', label: 'WordPress (dev)' }], store, refresher, extras, autoRefresh: true, readOnly: true, onActivity: (k) => { active.push(k) } })
  await new Promise<void>((r) => ro.listen(0, '127.0.0.1', r))
  const p = (ro.address() as AddressInfo).port
  try {
    calls.length = 0
    active.length = 0
    for (const path of ['/api/refresh', '/api/refresh?path=wp/dev', '/api/view', '/api/extras/refresh?locale=it&source=requests', '/api/extras/refresh?locale=it&source=all']) {
      const r = await req('POST', `/gte-dashboard${path}`, p)
      assert.equal(r.status, 503, path)
      assert.deepEqual(JSON.parse(r.body), { error: 'read-only' }, path)
    }
    assert.deepEqual(calls, [])
    assert.deepEqual(active, [], 'a refused press is not activity')
    assert.equal(JSON.parse((await req('GET', '/gte-dashboard/api/status?locale=it', p)).body).readOnly, true)
    assert.equal(JSON.parse((await req('GET', '/gte-dashboard/api/extras?locale=it', p)).body).readOnly, true)
    assert.deepEqual(calls, [])
  } finally {
    ro.close()
  }
})

test('not read-only (default): the reads say so', async () => {
  assert.equal(JSON.parse((await req('GET', '/gte-dashboard/api/status?locale=it')).body).readOnly, false)
  assert.equal(JSON.parse((await req('GET', '/gte-dashboard/api/extras?locale=it')).body).readOnly, false)
})

test('POST /api/extras/refresh refreshes one panel', async () => {
  calls.length = 0
  const r = await req('POST', '/gte-dashboard/api/extras/refresh?locale=it&source=stats:plugins')
  assert.equal(r.status, 202)
  assert.deepEqual(JSON.parse(r.body), { result: 'queued' })
  for (const q of ['locale=%3Cx%3E&source=requests', 'locale=it&source=everything', 'locale=it', 'locale=xx&source=requests']) {
    assert.equal((await req('POST', `/gte-dashboard/api/extras/refresh?${q}`)).status, 404, q)
  }
  assert.equal((await req('GET', '/gte-dashboard/api/extras/refresh?locale=it&source=requests')).status, 404)
  assert.deepEqual(calls, ['extras:it:stats:plugins', 'extras:xx:requests'], 'bad keys and sources never reach extras')
  assert.deepEqual(active, ['it'], 'a panel button press on a known locale is activity')
})

test('POST /api/extras/refresh?source=all refreshes every panel of the locale', async () => {
  calls.length = 0
  active.length = 0
  const r = await req('POST', '/gte-dashboard/api/extras/refresh?locale=it&source=all')
  assert.equal(r.status, 202)
  assert.deepEqual(JSON.parse(r.body), { result: 'queued' })
  assert.equal((await req('POST', '/gte-dashboard/api/extras/refresh?locale=xx&source=all')).status, 404)
  assert.deepEqual(calls, ['extras-all:it', 'extras-all:xx'])
  assert.deepEqual(active, ['it'])
})

test('GET /api/extras reads only', async () => {
  calls.length = 0
  const r = await req('GET', '/gte-dashboard/api/extras?locale=it')
  assert.equal(r.status, 200)
  assert.equal(r.headers['cache-control'], 'no-store')
  assert.deepEqual(JSON.parse(r.body), { requests: null, minAgeMs: 900_000, readOnly: false, stoppedAt: null, resumeAt: null })
  assert.equal((await req('GET', '/gte-dashboard/api/extras?locale=xx')).status, 404)
  assert.equal((await req('GET', '/gte-dashboard/api/extras?locale=%3Cx%3E')).status, 404)
  assert.deepEqual(calls, [])
})

test('static route rejects traversal', async () => {
  for (const p of ['/gte-dashboard/../package.json', '/gte-dashboard/%2e%2e/package.json', '/gte-dashboard/src/main.ts', '/gte-dashboard/projects.yaml', '/gte-dashboard/%2E%2E%2Fpackage.json']) {
    const r = await req('GET', p)
    assert.equal(r.status, 404, p)
  }
})

test('static files and security headers', async () => {
  const r = await req('GET', '/gte-dashboard/')
  assert.equal(r.status, 200)
  assert.equal(r.body, '<script type="module" src="./assets/index-AbC123.js"></script>')
  assert.match(String(r.headers['content-type']), /text\/html/)
  const csp = String(r.headers['content-security-policy'])
  assert.match(csp, /default-src 'self'/)
  assert.match(csp, /script-src 'self';/, 'no inline scripts')
  assert.equal(r.headers['x-content-type-options'], 'nosniff')
  // index.html must be revalidated; hashed assets never change.
  assert.equal(r.headers['cache-control'], 'no-cache')
  const js = await req('GET', '/gte-dashboard/assets/index-AbC123.js')
  assert.match(String(js.headers['content-type']), /text\/javascript/)
  assert.equal(js.headers['cache-control'], 'public, max-age=31536000, immutable')
  const css = await req('GET', '/gte-dashboard/assets/index-AbC123.css')
  assert.match(String(css.headers['content-type']), /text\/css/)
  const svg = await req('GET', '/gte-dashboard/favicon.svg')
  assert.match(String(svg.headers['content-type']), /image\/svg\+xml/)
  assert.equal(svg.headers['cache-control'], 'no-cache')
})

test('only files that existed at startup are served', async () => {
  writeFileSync(join(publicDir, 'assets', 'late.js'), 'x')
  assert.equal((await req('GET', '/gte-dashboard/assets/late.js')).status, 404)
  assert.equal((await req('GET', '/gte-dashboard/assets/')).status, 404)
  assert.equal((await req('GET', '/gte-dashboard/assets/missing.js')).status, 404)
})

test('base path with and without prefix', async () => {
  const a = await req('GET', '/api/locales')
  const b = await req('GET', '/gte-dashboard/api/locales')
  assert.equal(a.status, 200)
  assert.equal(a.body, b.body)
  assert.ok(JSON.parse(a.body).some((l: { key: string }) => l.key === 'de/formal'))
  const c = await req('GET', '/gte-dashboard?locale=tr')
  assert.equal(c.status, 301)
  assert.equal(c.headers.location, '/gte-dashboard/?locale=tr')
})

test('HEAD works on static files and locales', async () => {
  for (const p of ['/gte-dashboard/', '/gte-dashboard/assets/index-AbC123.js', '/gte-dashboard/api/locales']) {
    const r = await req('HEAD', p)
    assert.equal(r.status, 200, p)
    assert.equal(r.body, '', p)
  }
})


test('withPublicUrl: fills the absolute URLs of the share tags, or drops those tags without PUBLIC_URL', () => {
  const html = [
    '<head>',
    '    <meta property="og:title" content="GTE dashboard" />',
    '    <meta property="og:url" content="__PUBLIC_URL__/" />',
    '    <meta property="og:image" content="__PUBLIC_URL__/og-image.png" />',
    '</head>',
  ].join('\n')
  const on = withPublicUrl(html, 'https://example.org/gte-dashboard')
  assert.match(on, /og:url" content="https:\/\/example.org\/gte-dashboard\/"/)
  assert.match(on, /og:image" content="https:\/\/example.org\/gte-dashboard\/og-image.png"/)
  const off = withPublicUrl(html, null)
  assert.doesNotMatch(off, /__PUBLIC_URL__|og:url|og:image/)
  assert.match(off, /og:title/)
  assert.equal(withPublicUrl(html, 'https://example.org/x/'), withPublicUrl(html, 'https://example.org/x'), 'a trailing slash does not matter')
})

test('readOnly as a function: an automatic stop refuses refreshes from that moment; status and extras show stoppedAt', async () => {
  let stoppedAt: number | null = null
  const s = createServer({ basePath: '/gte-dashboard', publicDir, projects: () => [{ path: 'wp/dev', label: 'WordPress (dev)' }], store, refresher: { ...refresher, minAgeMs: 21_600_000 } as Refresher, extras, stoppedAt: () => stoppedAt, resumeAt: () => (stoppedAt === null ? null : stoppedAt + 86_400_000) })
  await new Promise<void>((r) => s.listen(0, '127.0.0.1', r))
  const p = (s.address() as AddressInfo).port
  try {
    calls.length = 0
    assert.equal((await req('POST', '/gte-dashboard/api/refresh', p)).status, 202)
    const st = JSON.parse((await req('GET', '/gte-dashboard/api/status?locale=it', p)).body)
    assert.equal(st.minAgeMs, 21_600_000)
    assert.equal(st.stoppedAt, null)
    stoppedAt = 1_800_000_000_000
    assert.equal((await req('POST', '/gte-dashboard/api/refresh', p)).status, 503)
    assert.deepEqual(calls, ['all'])
    const st2 = JSON.parse((await req('GET', '/gte-dashboard/api/status?locale=it', p)).body)
    assert.equal(st2.readOnly, true)
    assert.equal(st2.stoppedAt, 1_800_000_000_000)
    assert.equal(st2.resumeAt, 1_800_086_400_000, 'status shows when refresh comes back')
    assert.equal(JSON.parse((await req('GET', '/gte-dashboard/api/extras?locale=it', p)).body).stoppedAt, 1_800_000_000_000)
    assert.equal(JSON.parse((await req('GET', '/gte-dashboard/api/extras?locale=it', p)).body).resumeAt, 1_800_086_400_000)
  } finally {
    s.close()
  }
})

test('row refresh: limited per client IP (cf-connecting-ip from the local proxy); status shows the limit of the IP', async () => {
  const { createRowLimiter } = await import('../src/limiter.ts')
  let t = 1_800_000_000_000
  const rowLimiter = createRowLimiter({ now: () => t, pending: () => [] })
  const s = createServer({ basePath: '/gte-dashboard', publicDir, projects: () => [{ path: 'wp/dev', label: 'WordPress (dev)' }], store, refresher, extras, rowLimiter, now: () => t })
  await new Promise<void>((r) => s.listen(0, '127.0.0.1', r))
  const p = (s.address() as AddressInfo).port
  const post = (ip: string) => new Promise<{ status: number; body: string }>((resolve, reject) => {
    const r = http.request({ host: '127.0.0.1', port: p, method: 'POST', path: '/gte-dashboard/api/refresh?path=wp/dev', headers: { 'cf-connecting-ip': ip } }, (res) => {
      let body = ''
      res.on('data', (c) => (body += c))
      res.on('end', () => resolve({ status: res.statusCode!, body }))
    })
    r.on('error', reject)
    r.end()
  })
  const status = (ip: string) => new Promise<any>((resolve, reject) => {
    http.get({ host: '127.0.0.1', port: p, path: '/gte-dashboard/api/status?locale=it', headers: { 'cf-connecting-ip': ip } }, (res) => {
      let body = ''
      res.on('data', (c) => (body += c))
      res.on('end', () => resolve(JSON.parse(body)))
    }).on('error', reject)
  })
  try {
    calls.length = 0
    const a = await post('203.0.113.7')
    assert.equal(a.status, 202)
    assert.equal(JSON.parse(a.body).queued, true)
    const b = await post('203.0.113.7')
    assert.equal(b.status, 429, 'the second press of the IP waits 10 s')
    assert.equal(JSON.parse(b.body).rowLimit.nextAt, t + 10_000)
    assert.equal((await post('198.51.100.9')).status, 202, 'another IP is separate')
    assert.deepEqual(calls, ['one:wp/dev', 'one:wp/dev'])
    assert.deepEqual((await status('203.0.113.7')).rowLimit, { used: 1, max: 5, nextAt: t + 10_000, pending: 0 })
    t += 10_000
    assert.equal((await post('203.0.113.7')).status, 202)
  } finally {
    s.close()
  }
})

test('POST /api/extras/refresh accepts source=requests:feed', async () => {
  calls.length = 0
  assert.equal((await req('POST', '/gte-dashboard/api/extras/refresh?locale=it&source=requests:feed')).status, 202)
  assert.deepEqual(calls, ['extras:it:requests:feed'])
})

test('owner IPs: no row limit, no minimum ages; status and extras report 0 for them only', async () => {
  const { createRowLimiter } = await import('../src/limiter.ts')
  const t = 1_800_000_000_000
  const rowLimiter = createRowLimiter({ now: () => t, pending: () => [] })
  const s = createServer({ basePath: '/gte-dashboard', publicDir, projects: () => [{ path: 'wp/dev', label: 'WordPress (dev)' }], store, refresher: { ...refresher, minAgeMs: 14_400_000, rowMinAgeMs: 900_000 } as Refresher, extras, rowLimiter, ownerIps: ['192.0.2.1'], now: () => t })
  await new Promise<void>((r) => s.listen(0, '127.0.0.1', r))
  const p = (s.address() as AddressInfo).port
  // The owner: the IP and the dev header (dev mode on). Either one alone is a normal visitor.
  const call = (method: string, path: string, ip: string, key: string | null = ip === '192.0.2.1' ? '1' : null) => new Promise<{ status: number; body: any }>((resolve, reject) => {
    const r = http.request({ host: '127.0.0.1', port: p, method, path: `/gte-dashboard${path}`, headers: { 'cf-connecting-ip': ip, ...(key === null ? {} : { 'x-gte-dashboard-dev': key }) } }, (res) => {
      let body = ''
      res.on('data', (c) => (body += c))
      res.on('end', () => resolve({ status: res.statusCode!, body: body ? JSON.parse(body) : null }))
    })
    r.on('error', reject)
    r.end()
  })
  try {
    calls.length = 0
    for (let i = 0; i < 8; i++) assert.equal((await call('POST', '/api/refresh?path=wp/dev', '192.0.2.1')).status, 202, `owner press ${i + 1}`)
    await call('POST', '/api/refresh', '192.0.2.1')
    await call('POST', '/api/extras/refresh?locale=it&source=stats:plugins', '192.0.2.1')
    await call('POST', '/api/extras/refresh?locale=it&source=all', '192.0.2.1')
    await call('POST', '/api/refresh', '203.0.113.7')
    await call('POST', '/api/extras/refresh?locale=it&source=stats:plugins', '203.0.113.7')
    assert.deepEqual(calls, [...Array(8).fill('one!:wp/dev'), 'all!', 'extras!:it:stats:plugins', 'extras-all!:it', 'all', 'extras:it:stats:plugins'])
    const own = (await call('GET', '/api/status?locale=it', '192.0.2.1')).body
    assert.deepEqual([own.minAgeMs, own.rowMinAgeMs, own.rowLimit], [0, 0, null])
    const other = (await call('GET', '/api/status?locale=it', '203.0.113.7')).body
    assert.deepEqual([other.minAgeMs, other.rowMinAgeMs], [14_400_000, 900_000])
    assert.equal((await call('GET', '/api/extras?locale=it', '192.0.2.1')).body.minAgeMs, 0)
    assert.equal((await call('GET', '/api/extras?locale=it', '203.0.113.7')).body.minAgeMs, 900_000)
    assert.equal((await call('GET', '/api/status?locale=it', '192.0.2.1', null)).body.minAgeMs, 14_400_000, 'owner IP without the header')
    assert.equal((await call('GET', '/api/status?locale=it', '192.0.2.1', '0')).body.minAgeMs, 14_400_000, 'owner IP with dev mode off')
    assert.equal((await call('GET', '/api/status?locale=it', '203.0.113.7', '1')).body.minAgeMs, 14_400_000, 'the header from another IP')
    // /api/me: the page shows the Developer mode toggle only for an owner IP.
    assert.deepEqual((await call('GET', '/api/me', '192.0.2.1')).body, { ownerIp: true, dev: true })
    assert.deepEqual((await call('GET', '/api/me', '192.0.2.1', null)).body, { ownerIp: true, dev: false })
    assert.deepEqual((await call('GET', '/api/me', '203.0.113.7', '1')).body, { ownerIp: false, dev: false })
  } finally {
    s.close()
  }
})
