import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseChangelog } from './changelog.ts'
import { createClient, type Ceiling } from './client.ts'
import { createExtras, type ExtrasEntry } from './extras.ts'
import { createGate, type GateState } from './gate.ts'
import { CEILING, LOCALE_MIN_AGE_MS, ROW_MIN_AGE_MS, env } from './config.ts'
import { createRowLimiter } from './limiter.ts'
import { ACTIVE_WINDOW_MS, RUN_LIMIT_MS, activeLocales, createNightly, runNight } from './nightly.ts'
import { loadProjects } from './projects.ts'
import { createRefresher } from './refresher.ts'
import { createServer } from './server.ts'
import { settleStartup } from './startup.ts'
import { createStop } from './stop.ts'
import { createSlackNotifier, slackFromEnv } from './notify.ts'
import { createJsonMap, createStore } from './store.ts'
import { listLocales } from './view.ts'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const cfg = env()
const projects = loadProjects(join(root, 'projects.yaml'))
const store = createStore(join(cfg.dataDir, 'store.json'))
// Pauses, last request times, the extras budget and an unfinished refresh run survive a restart.
const state = createJsonMap<unknown>(join(cfg.dataDir, 'state.json'), 'state')
// Read-only mode: a second guard under the server's refusals. Any request that still gets
// this far fails here and never reaches the network.
const blocked = (): Promise<Response> => Promise.reject(new Error('read-only mode: no requests to wordpress.org'))
// The automatic stop: the third block (429, 403, …) in 24 h switches refresh off. If all were 429s,
// refresh comes back on its own after STOP_HOURS; otherwise the owner clears it.
const slackCfg = slackFromEnv()
const slack = slackCfg ? createSlackNotifier(slackCfg, { userAgent: cfg.userAgent }) : null
const utc = (t: number) => `${new Date(t).toISOString().slice(0, 16).replace('T', ' ')} UTC`
const stopFile = join(cfg.dataDir, 'stop.json')
const stop = createStop({
  file: stopFile,
  stopMs: cfg.stopMs,
  onStop: (host, at, resumeAt) => {
    void slack?.send(
      `:octagonal_sign: GTE dashboard stopped refreshing at ${utc(at)}: ` +
        `${host} answered with a block (429/403), the 3rd in 24 h. The page now serves the saved data.\n` +
        (resumeAt !== null
          ? `Refresh comes back on its own at ${utc(resumeAt)} (\`resumeAt\` in \`${stopFile}\`). To end it now: \`systemctl stop gte-dashboard\`, delete the file, \`systemctl start gte-dashboard\`.`
          : `A block was not a 429, so it does not come back on its own. To clear: \`systemctl stop gte-dashboard\`, delete \`${stopFile}\`, \`systemctl start gte-dashboard\`.`) +
        (cfg.publicUrl ? `\n${cfg.publicUrl}/` : ''),
    )
  },
  onResume: (at) => {
    void slack?.send(`:arrow_forward: GTE dashboard refresh is on again (${utc(at)}), after an automatic stop.` + (cfg.publicUrl ? `\n${cfg.publicUrl}/` : ''))
  },
})
const readOnly = () => cfg.readOnly || stop.stoppedAt() !== null
const guarded: typeof fetch = (input, init) => (readOnly() ? blocked() : globalThis.fetch(input, init))
function host(name: string, gapMs?: number, ceiling?: Ceiling) {
  const key = `gate:${name}`
  const gate = createGate({
    name,
    saved: state.data.get(key) as GateState | undefined,
    onBlock: (status) => stop.block(name, status),
    save: (s, urgent) => {
      state.set(key, s)
      if (urgent) void state.flush()
    },
  })
  const client = createClient({ fetch: guarded }, { name, gapMs, userAgent: cfg.userAgent, lastRequestAt: gate.lastRequestAt(), onRequestEnd: (at) => gate.noteRequest(at), ceiling })
  return { get: client.get, gate }
}
// One gate per host: a 429 on translate.wordpress.org stops the project refresh and the extras.
const translate = host('translate.wordpress.org', cfg.gapMs, { api: cfg.ceilingApi, page: cfg.ceilingPages, windowMs: CEILING.windowMs })
const make = host('make.wordpress.org')
const refresher = createRefresher({ get: translate.get, gate: translate.gate, store, projects: () => projects, gapMs: cfg.gapMs, minAgeMs: cfg.coreLockMs, rowMinAgeMs: ROW_MIN_AGE_MS })
const rowLimiter = createRowLimiter({ pending: () => refresher.pending().paths })
// A read-only start drops the saved run and the night run time, so switching read-only off
// later sends no burst of requests (see settleStartup).
const saved = settleStartup({ get: (k) => state.data.get(k), set: (k, v) => state.set(k, v) }, readOnly())
if (saved) refresher.resume(saved)
const resumed = refresher.pending().paths.length
if (readOnly()) void state.flush()
const extrasMap = createJsonMap<ExtrasEntry>(join(cfg.dataDir, 'extras.json'), 'entries')
const extras = createExtras({
  translate,
  make,
  map: extrasMap,
  gapMs: cfg.gapMs,
  minAgeMs: LOCALE_MIN_AGE_MS,
  requestCounts: cfg.requestCounts,
  locale: (key) => listLocales(projects, store).find((l) => l.key === key) ?? null,
})
// Panel button presses per locale: the night run refreshes the locales with one in the last 7 days.
type Activity = Record<string, number>
const activity = (): Activity => (state.data.get('activity') as Activity | undefined) ?? {}
function onActivity(key: string): void {
  const now = Date.now()
  const kept = Object.fromEntries(Object.entries(activity()).filter(([, at]) => now - at <= ACTIVE_WINDOW_MS))
  state.set('activity', { ...kept, [key]: now })
}
const nightly = cfg.nightly
  ? createNightly({
      at: cfg.nightly,
      lastRun: { get: () => (state.data.get('nightly:lastRun') as number | undefined) ?? null, set: (at) => { state.set('nightly:lastRun', at); void state.flush() } },
      run: async () => {
        const started = Date.now()
        const keys = activeLocales(activity(), started)
        console.log(`nightly: start; core data, then ${keys.length} locale(s)${keys.length ? `: ${keys.join(', ')}` : ''}`)
        const r = await runNight(
          {
            refreshCore: () => refresher.refreshEverything(),
            coreIdle: () => refresher.idle(),
            locales: () => keys,
            refreshPanels: (k) => extras.refreshLocale(k),
            panelsIdle: () => extras.idle(),
            ready: () => !translate.gate.paused(),
            hasRoom: () => extras.nightRoom(),
            sleep: (ms) => new Promise((res) => setTimeout(res, ms)),
            now: Date.now,
            log: console.log,
          },
          started + RUN_LIMIT_MS,
        )
        console.log(`nightly: done in ${Math.round((Date.now() - started) / 60_000)} min; ${r.locales} locale(s)` + (r.skipped ? `, ${r.skipped} skipped at the time limit` : ''))
      },
    })
  : null
const publicDir = join(root, 'dist')
if (!existsSync(join(publicDir, 'index.html'))) {
  console.error(`gte-dashboard: ${publicDir}/index.html is missing; run \`npm run build\` first`)
  process.exit(1)
}
// The release version (SemVer, CHANGELOG.md): an open page compares it after a deploy.
const { version } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as { version: string }
const changes = existsSync(join(root, 'CHANGELOG.md')) ? parseChangelog(readFileSync(join(root, 'CHANGELOG.md'), 'utf8')) : []
const server = createServer({ basePath: cfg.basePath, publicDir, projects: () => projects, store, refresher, extras, autoRefresh: cfg.autoRefresh, readOnly: cfg.readOnly, stoppedAt: stop.stoppedAt, resumeAt: stop.resumeAt, rowLimiter, ownerIps: cfg.ownerIps, onActivity, publicUrl: cfg.publicUrl, version, changes })

server.listen(cfg.port, cfg.host, () => {
  const paused = translate.gate.pausedUntil()
  console.log(
    `gte-dashboard: ${cfg.readOnly ? 'READ-ONLY (no requests to wordpress.org), ' : ''}${stop.stoppedAt() !== null ? `STOPPED since ${new Date(stop.stoppedAt()!).toISOString()} after repeated blocks (${stop.resumeAt() !== null ? `resumes on its own at ${new Date(stop.resumeAt()!).toISOString()}` : `delete ${stopFile} and restart to clear`}), ` : ''}${projects.length} projects, ${store.all().size} cached, ${cfg.gapMs / 1000} s between requests, core lock ${cfg.coreLockMs / 3_600_000} h (row buttons ${ROW_MIN_AGE_MS / 60_000} min, 5 per IP), at most ${cfg.ceilingApi} API calls and ${cfg.ceilingPages} pages in ${CEILING.windowMs / 60_000} min, locale panels ${LOCALE_MIN_AGE_MS / 60_000} min, request counts from the ${cfg.requestCounts === 'page' ? 'locale page' : 'API'}, auto refresh ${cfg.autoRefresh ? 'on' : 'off'}${cfg.ownerIps.length ? `, ${cfg.ownerIps.length} owner IP(s) without limits in dev mode` : ''}, stop ${cfg.stopMs / 3_600_000} h, Slack notices ${slack ? 'on' : 'off'}` +
      (resumed ? `, resuming a run of ${resumed}` : '') +
      (paused ? `, paused until ${new Date(paused).toISOString()}` : '') +
      `, night run ${cfg.nightly ? `${String(cfg.nightly.h).padStart(2, '0')}:${String(cfg.nightly.m).padStart(2, '0')} UTC` : 'off'}` +
      `; listening on http://${cfg.host}:${cfg.port}${cfg.basePath}/`,
  )
  void nightly?.start()
})

async function shutdown(signal: string): Promise<void> {
  console.log(`gte-dashboard: ${signal}, shutting down`)
  server.close()
  if (!readOnly()) state.set('refresh:pending', refresher.pending())
  await Promise.all([store.flush(), extrasMap.flush(), state.flush()])
  process.exit(0)
}
process.on('SIGTERM', () => void shutdown('SIGTERM'))
process.on('SIGINT', () => void shutdown('SIGINT'))
