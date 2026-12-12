// New-release notice: the page compares its own build with the one the server serves now.

export type ChangeSection = { title: string; items: string[] }
export type ChangeRelease = { version: string; date: string; sections: ChangeSection[] }
/** What GET /api/version answers. `changes`: released versions from CHANGELOG.md, newest first. */
export type ServerVersion = { version: string | null; build: string | null; changes?: ChangeRelease[] }
export type Release = { version: string; bumped: boolean }

/** Ask again at least this often while the tab stays open. */
export const VERSION_CHECK_MS = 10 * 60_000
/** Focus and visibility events can come in bursts: at most one check per minute. */
const MIN_GAP_MS = 60_000

/** The content-hashed entry script of the running page (`index-<hash>.js`); null in the Vite dev server. */
export function pageBuild(scriptSrcs: string[]): string | null {
  for (const src of scriptSrcs) {
    const m = src.match(/\/assets\/(index-[\w-]+\.js)$/)
    if (m) return m[1]
  }
  return null
}

/**
 * A different build on the server means a deploy since this page loaded, also without a
 * version bump. `bumped` says whether the version number changed (then the changelog has news).
 */
export function newRelease(ownBuild: string | null, ownVersion: string, server: ServerVersion): Release | null {
  if (!ownBuild || !server.build || server.build === ownBuild) return null
  const version = server.version ?? ownVersion
  return { version, bumped: version !== ownVersion }
}

export function checkDue(lastCheck: number, now: number): boolean {
  return now - lastCheck >= MIN_GAP_MS
}

/** SemVer order of two `MAJOR.MINOR.PATCH` versions (pre-release tags are not used here). */
export function compareVersions(a: string, b: string): number {
  const pa = a.split('.').map(Number)
  const pb = b.split('.').map(Number)
  for (let i = 0; i < 3; i++) {
    const d = (pa[i] || 0) - (pb[i] || 0)
    if (d) return d
  }
  return 0
}

/** The releases this tab does not have yet, newest first: the notice lists them. */
export function missedReleases(ownVersion: string, changes: ChangeRelease[] | undefined): ChangeRelease[] {
  return (changes ?? []).filter((r) => compareVersions(r.version, ownVersion) > 0)
}

export type Notice = Release & { build: string; missed: ChangeRelease[] }

/**
 * Asks the server for its build and reports each new one. It keeps asking after the first
 * notice: a second deploy while the notice is open updates it (newest version, every missed release).
 */
export function createVersionWatcher(o: { own: string; ownVersion: string; fetch: () => Promise<ServerVersion | null>; now: () => number; onChange: (n: Notice) => void }) {
  let last = -Infinity
  let shown: string | null = null
  return {
    async check(): Promise<void> {
      if (!checkDue(last, o.now())) return
      last = o.now()
      let body: ServerVersion | null
      try { body = await o.fetch() } catch { return /* offline: try again at the next check */ }
      const r = body ? newRelease(o.own, o.ownVersion, body) : null
      if (!r || !body?.build || body.build === shown) return
      shown = body.build
      o.onChange({ ...r, build: body.build, missed: missedReleases(o.ownVersion, body.changes) })
    },
  }
}
