// Shapes of the server's JSON answers (src/view.ts, src/extras.ts, src/wporg-pages.ts).
import type { ProjectRef, RowLike } from './logic.ts'

export type LocaleInfo = { key: string; name: string; wpLocale: string | null }

export type Links = { set: string; waiting: string; untranslated: string; fuzzy: string }
export type Row = RowLike & { stale: boolean; error: string | null; lastModified: string | null; links: Links | null; refresh: 'current' | 'queued' | null }

export type Progress = { done: number; total: number; etaMs: number }
export type Status = { locale: LocaleInfo; now: number; refreshing: boolean; pausedUntil: number | null; progress: Progress | null; autoRefresh: boolean; readOnly?: boolean; stoppedAt?: number | null; resumeAt?: number | null; minAgeMs?: number | null; rowMinAgeMs?: number | null; rowLimit?: { used: number; max: number; nextAt: number | null; pending: number } | null; rows: Row[] }

export type Me = { ownerIp: boolean; dev: boolean }

export type Panel<T> = { data: T | null; fetchedAt: number | null; error: string | null; maxAge: number; pending: boolean }
export type RequestCounts = { label: string; percent: number; waiting: number; fuzzy: number; untranslated: number; link: string }
export type Request = {
  title: string
  link: string
  date: number
  author: string
  comments: number
  locales: string[]
  projects: ProjectRef[]
  counts: RequestCounts[]
}
export type Card = ProjectRef & { name: string; waitingFuzzy: number; remaining: number; percent: number }
export type StatRow = ProjectRef & { name: string; installs: number; percent: number; translated: number; untranslated: number; fuzzy: number; waiting: number }
export type TopSummary = { total: number; at90: number; at100: number; near: StatRow[]; waiting: StatRow[]; next?: StatRow[]; change: { since: string; at90: number } | null }
export type ProjectType = 'plugins' | 'themes'
export type Order = 'most' | 'oldest'

export type Extras = {
  /** listPending: the request list itself is loading; pending also covers the plugin counts. Older servers do not send it. */
  requests: (Panel<Request[]> & { listPending?: boolean }) | null
  waiting: Record<ProjectType, Record<Order, Panel<Card[]> & { pages?: number | null; loaded?: number | null; listPending?: boolean }>>
  top: Record<ProjectType, Panel<TopSummary>>
  pausedUntil: number | null
  /** The server serves saved data only (READ_ONLY=1): no refresh is possible. */
  readOnly?: boolean
  /** When the automatic stop switched refresh off (repeated blocks); null: not stopped. */
  stoppedAt?: number | null
  /** When that stop ends on its own; null: the maintainer clears it. */
  resumeAt?: number | null
  /** A panel button does nothing for data younger than this. */
  minAgeMs?: number
  /** This locale's place in the shared request queue; null when it has nothing queued. */
  queue: { ahead: number; etaMs: number } | null
}
