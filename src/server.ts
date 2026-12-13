import http from 'node:http'
import { readdirSync, readFileSync } from 'node:fs'
import { extname, join } from 'node:path'
import type { ChangeRelease } from './changelog.ts'
import type { Extras, Source } from './extras.ts'
import type { Project } from './projects.ts'
import type { RowLimiter } from './limiter.ts'
import type { Refresher } from './refresher.ts'
import type { Store } from './store.ts'
import { buildStatus, listLocales } from './view.ts'

export type ServerDeps = {
  basePath: string
  publicDir: string
  projects: () => Project[]
  store: Store
  refresher: Refresher
  extras: Extras
  now?: () => number
  /** Refresh old core data when a person interacts with the page (POST /api/view). Default off. */
  autoRefresh?: boolean
  /** The public address of the page (PUBLIC_URL), for the absolute URLs of the share tags. */
  publicUrl?: string | null
  /** Serve the saved data only: every refresh endpoint refuses (READ_ONLY=1). */
  readOnly?: boolean
  /** When the automatic stop (repeated blocks) switched refresh off; null: not stopped. */
  stoppedAt?: () => number | null
  /** When an automatic stop ends on its own; null: only the owner clears it. */
  resumeAt?: () => number | null
  /** Row refresh buttons per client IP; without it, row presses are not limited. */
  rowLimiter?: RowLimiter
  /** Client IPs that skip the row limit and every minimum age (the owner, while developing), but only with dev mode on (`x-gte-dashboard-dev: 1`). */
  ownerIps?: string[]
  /** The release version (package.json), for GET /api/version. */
  version?: string
  /** Released versions from CHANGELOG.md, newest first: the notice shows the ones a tab missed. */
  changes?: ChangeRelease[]
  /** A person pressed a panel refresh button for this locale (the night run uses it). */
  onActivity?: (key: string) => void
}

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.json': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
}

// style-src needs 'unsafe-inline' for style attributes (Radix positions popovers with them);
// scripts stay 'self' only.
const CSP = "default-src 'self'; style-src 'self' 'unsafe-inline'; script-src 'self'; font-src 'self'; img-src 'self' data:; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"
/** GlotPress locale slug, optionally followed by a set slug: tr, pt-br, art-xemoji, de/formal. */
const SOURCE_RE = /^(all|requests|requests:feed|waiting:(plugins|themes):(most|oldest)|stats:(plugins|themes))$/
const LOCALE_KEY_RE = /^[a-z]{2,3}(-[a-z0-9]{1,10})*(\/[a-z0-9-]{1,20})?$/

/**
 * The client IP. Behind the local proxy (LiteSpeed behind Cloudflare) the socket address is
 * the loopback, and the proxy passes Cloudflare's `cf-connecting-ip`; else the socket address.
 */
export function clientIp(req: http.IncomingMessage): string {
  const sock = req.socket.remoteAddress ?? ''
  const local = sock === '127.0.0.1' || sock === '::1' || sock === '::ffff:127.0.0.1'
  const h = (name: string) => {
    const v = req.headers[name]
    return (Array.isArray(v) ? v[0] : v)?.split(',')[0].trim() || null
  }
  return (local && (h('cf-connecting-ip') ?? h('x-forwarded-for'))) || sock
}

function send(res: http.ServerResponse, status: number, body: string | Buffer, headers: Record<string, string>): void {
  res.writeHead(status, { 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', ...headers })
  // http.ServerResponse drops the body for HEAD requests by itself.
  res.end(body)
}
const json = (res: http.ServerResponse, status: number, body: unknown) =>
  send(res, status, JSON.stringify(body), { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' })
const notFound = (res: http.ServerResponse) => json(res, 404, { error: 'not found' })

type StaticFile = { body: Buffer; type: string; immutable: boolean }

/**
 * Reads the build (index.html + content-hashed assets/) once at startup. Only these files
 * are ever served, so nothing outside the build directory can be reached.
 */
/**
 * Share previews (Slack, social sites) need absolute URLs. index.html holds `__PUBLIC_URL__`;
 * without a public URL the lines that need it are dropped and the other share tags stay.
 */
/** The content-hashed entry script of a Vite build (`index-<hash>.js`): it changes with every deploy that changes the page. */
export function buildId(html: string): string | null {
  return html.match(/assets\/(index-[\w-]+\.js)/)?.[1] ?? null
}

export function withPublicUrl(html: string, publicUrl: string | null): string {
  if (publicUrl) return html.replaceAll('__PUBLIC_URL__', publicUrl.replace(/\/+$/, ''))
  return html.split('\n').filter((l) => !l.includes('__PUBLIC_URL__')).join('\n')
}

function loadStatic(dir: string, prefix = ''): Map<string, StaticFile> {
  const out = new Map<string, StaticFile>()
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const rel = `${prefix}/${e.name}`
    if (e.isDirectory()) {
      for (const [k, v] of loadStatic(join(dir, e.name), rel)) out.set(k, v)
      continue
    }
    const type = TYPES[extname(e.name)]
    if (!e.isFile() || !type) continue
    out.set(rel, { body: readFileSync(join(dir, e.name)), type, immutable: rel.startsWith('/assets/') })
  }
  return out
}

export function createServer(d: ServerDeps): http.Server {
  const now = d.now ?? Date.now
  const stoppedAt = () => d.stoppedAt?.() ?? null
  const resumeAt = () => d.resumeAt?.() ?? null
  const readOnly = () => Boolean(d.readOnly) || stoppedAt() !== null
  const owners = new Set(d.ownerIps ?? [])
  const isOwnerIp = (req: http.IncomingMessage) => owners.has(clientIp(req))
  // Dev mode is an on/off switch: without it, the owner sees the dashboard as everybody else does.
  const isOwner = (req: http.IncomingMessage) => req.headers['x-gte-dashboard-dev'] === '1' && isOwnerIp(req)
  const files = loadStatic(d.publicDir)
  const index = files.get('/index.html')
  if (index) index.body = Buffer.from(withPublicUrl(index.body.toString('utf8'), d.publicUrl ?? null))
  // An open page asks this to see that a new version was deployed (it shows a "refresh" notice).
  const versionInfo = { version: d.version ?? null, build: index ? buildId(index.body.toString('utf8')) : null, changes: (d.changes ?? []).slice(0, 10) }

  async function handle(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    const raw = req.url ?? '/'
    // Reject any dot segment, encoded or not, before URL parsing can normalize it away.
    if (/(^|\/|%2f)(\.|%2e){2}(\/|%2f|$|\?)/i.test(raw)) return notFound(res)
    const url = new URL(raw, 'http://localhost')
    let path = url.pathname
    if (d.basePath && path === d.basePath) {
      return send(res, 301, '', { Location: `${d.basePath}/${url.search}` })
    }
    if (d.basePath && path.startsWith(`${d.basePath}/`)) path = path.slice(d.basePath.length)

    const read = req.method === 'GET' || req.method === 'HEAD'
    if (read && path === '/api/me') {
      return json(res, 200, { ownerIp: isOwnerIp(req), dev: isOwner(req) })
    }
    if (read && path === '/api/version') return json(res, 200, versionInfo)
    if (read && path === '/api/locales') {
      return json(res, 200, listLocales(d.projects(), d.store))
    }
    // Read-only mode: nothing may start a request to wordpress.org.
    if (readOnly() && req.method === 'POST' && (path === '/api/view' || path === '/api/refresh' || path === '/api/extras/refresh')) {
      return json(res, 503, { error: 'read-only' })
    }
    if (req.method === 'GET' && path === '/api/status') {
      const key = url.searchParams.get('locale') ?? ''
      if (!LOCALE_KEY_RE.test(key)) return json(res, 404, { error: 'unknown locale' })
      const status = buildStatus(key, d.projects(), d.store, d.refresher.state(), now())
      const own = isOwner(req)
      return status ? json(res, 200, { ...status, autoRefresh: Boolean(d.autoRefresh), readOnly: readOnly(), stoppedAt: stoppedAt(), resumeAt: resumeAt(), minAgeMs: own ? 0 : d.refresher.minAgeMs ?? null, rowMinAgeMs: own ? 0 : d.refresher.rowMinAgeMs ?? null, rowLimit: own ? null : d.rowLimiter?.state(clientIp(req)) ?? null }) : json(res, 404, { error: 'unknown locale' })
    }
    // The page sends this only after a person interacts with it, so bots that only load the
    // page (or poll /api/status) never cause upstream requests.
    // Off by default: then only the refresh buttons fetch core data.
    if (req.method === 'POST' && path === '/api/view') {
      if (!d.autoRefresh) return json(res, 202, { queued: false })
      d.refresher.onPageView()
      return json(res, 202, { queued: true })
    }
    // Locale panels refresh only on a person's button press: one panel, or all of them (`source=all`).
    if (req.method === 'POST' && path === '/api/extras/refresh') {
      const key = url.searchParams.get('locale') ?? ''
      const source = url.searchParams.get('source') ?? ''
      const ok = LOCALE_KEY_RE.test(key) && SOURCE_RE.test(source)
      // `all`: the "Refresh locale data" button, every panel of the locale.
      const force = { force: isOwner(req) }
      const result = !ok ? 'unknown' : source === 'all' ? d.extras.refreshLocale(key, force) : d.extras.refresh(key, source as Source, force)
      if (result === 'unknown') return json(res, 404, { error: 'unknown locale or source' })
      d.onActivity?.(key)
      return json(res, 202, { result })
    }
    if (req.method === 'GET' && path === '/api/extras') {
      const key = url.searchParams.get('locale') ?? ''
      const v = LOCALE_KEY_RE.test(key) ? d.extras.view(key) : null
      return v ? json(res, 200, { ...v, ...(isOwner(req) ? { minAgeMs: 0 } : {}), readOnly: readOnly(), stoppedAt: stoppedAt(), resumeAt: resumeAt() }) : json(res, 404, { error: 'unknown locale' })
    }
    if (req.method === 'POST' && path === '/api/refresh') {
      const p = url.searchParams.get('path')
      if (p === null) {
        d.refresher.refreshAll({ force: isOwner(req) })
        return json(res, 202, { queued: true })
      }
      if (!d.projects().some((x) => x.path === p)) return json(res, 404, { error: 'unknown project' })
      const ip = clientIp(req)
      if (isOwner(req)) return json(res, 202, { queued: d.refresher.refreshOne(p, { force: true }), rowLimit: null })
      if (d.rowLimiter && !d.rowLimiter.allowed(ip)) return json(res, 429, { error: 'wait', rowLimit: d.rowLimiter.state(ip) })
      const queued = d.refresher.refreshOne(p)
      if (queued) d.rowLimiter?.press(ip, p)
      return json(res, 202, { queued, rowLimit: d.rowLimiter?.state(ip) ?? null })
    }
    const f = read ? files.get(path === '/' ? '/index.html' : path) : undefined
    if (f) {
      // Hashed assets never change; everything else (index.html) must be revalidated.
      const headers: Record<string, string> = { 'Content-Type': f.type, 'Cache-Control': f.immutable ? 'public, max-age=31536000, immutable' : 'no-cache' }
      if (f.type.startsWith('text/html')) headers['Content-Security-Policy'] = CSP
      return send(res, 200, f.body, headers)
    }
    return notFound(res)
  }

  return http.createServer((req, res) => {
    handle(req, res).catch((err: unknown) => {
      console.error(`server: ${req.method} ${req.url}: ${(err as Error).message}`)
      if (!res.headersSent) json(res, 500, { error: 'internal error' })
      else res.destroy()
    })
  })
}
