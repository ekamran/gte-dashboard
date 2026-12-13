import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'

const DAY = 86_400_000
/** Blocks (429, 403, …) in 24 h that stop every refresh. */
export const BLOCK_LIMIT = 3
/** Default length of a stop that ends on its own. */
export const STOP_MS = DAY

/**
 * `blocks`: times of the blocks in the last 24 h. `hard`: the times of those that were not a 429
 * (403 and the like): with one of them in the last 24 h the stop does not end on its own.
 * `resumeAt`: when the stop ends on its own; null while stopped means only the owner clears it.
 */
type StopFile = { blocks: number[]; hard: number[]; stoppedAt: number | null; resumeAt: number | null }
const isNum = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x)
const nums = (x: unknown): number[] => (Array.isArray(x) ? x.filter(isNum) : [])

/**
 * The automatic stop. Each block from a wordpress.org host is counted; the BLOCK_LIMIT-th
 * block in 24 h switches the instance to read-only behavior. The stop is written to `file`
 * at once and survives restarts. If every block in the last 24 h was a 429, the stop ends
 * on its own after `stopMs` (`resumeAt` in the file; the owner can edit it). With a 403 or
 * a similar status among them, only the owner clears it: stop the service, delete the file, start it.
 */
export function createStop(o: {
  file: string
  now?: () => number
  log?: (m: string) => void
  stopMs?: number
  onStop?: (host: string, at: number, resumeAt: number | null) => void
  onResume?: (at: number) => void
}) {
  const now = o.now ?? Date.now
  const log = o.log ?? console.log
  const stopMs = o.stopMs ?? STOP_MS
  let s: StopFile = { blocks: [], hard: [], stoppedAt: null, resumeAt: null }
  try {
    const raw = JSON.parse(readFileSync(o.file, 'utf8')) as Record<string, unknown>
    s = { blocks: nums(raw.blocks), hard: nums(raw.hard), stoppedAt: isNum(raw.stoppedAt) ? raw.stoppedAt : null, resumeAt: isNum(raw.resumeAt) ? raw.resumeAt : null }
  } catch {
    // No file (or a broken one): no blocks, not stopped.
  }
  const write = () => {
    mkdirSync(dirname(o.file), { recursive: true })
    writeFileSync(`${o.file}.tmp`, JSON.stringify(s))
    renameSync(`${o.file}.tmp`, o.file)
  }
  /** Ends a stop whose time has come. Every read goes through here, so no timer is needed. */
  const settle = () => {
    if (s.stoppedAt === null || s.resumeAt === null || now() < s.resumeAt) return
    const at = now()
    s.stoppedAt = null
    s.resumeAt = null
    write()
    log(`stop: resumed at ${new Date(at).toISOString()}; refresh is on again`)
    o.onResume?.(at)
  }
  return {
    stoppedAt: (): number | null => {
      settle()
      return s.stoppedAt
    },
    resumeAt: (): number | null => {
      settle()
      return s.resumeAt
    },
    /** A host answered with a block status. */
    block(host: string, status?: number): void {
      const t = now()
      s.blocks = [...s.blocks.filter((b) => b > t - DAY), t]
      s.hard = [...s.hard.filter((b) => b > t - DAY), ...(status === 429 ? [] : [t])]
      if (s.stoppedAt === null && s.blocks.length >= BLOCK_LIMIT) {
        s.stoppedAt = t
        s.resumeAt = s.hard.length === 0 ? t + stopMs : null
        const until = s.resumeAt === null ? `${o.file} is deleted and the service restarts (a non-429 block)` : new Date(s.resumeAt).toISOString()
        log(`stop: ${host}: block ${s.blocks.length} in 24 h; every refresh is stopped until ${until}`)
        write()
        o.onStop?.(host, t, s.resumeAt)
        return
      }
      write()
    },
  }
}

export type Stop = ReturnType<typeof createStop>
