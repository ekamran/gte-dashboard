import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createGate, type GateState } from '../src/gate.ts'

const T0 = 1_800_000_000_000
const MIN = 60_000

function setup(saved?: GateState | null) {
  let t = T0
  const saves: { s: GateState; urgent: boolean }[] = []
  const g = createGate({ name: 'h', now: () => t, log: () => {}, saved, save: (s, urgent) => saves.push({ s, urgent }) })
  return { g, saves, clock: { set: (v: number) => { t = v } } }
}

test('a pause is saved at once (urgent) and a saved pause holds after a restart', () => {
  const a = setup()
  a.g.pause(30 * MIN)
  assert.deepEqual(a.saves.at(-1), { s: { pausedUntil: T0 + 30 * MIN, lastRequestAt: null, spent: [], strikes: [T0] }, urgent: true })
  const b = setup(a.saves.at(-1)!.s)
  assert.equal(b.g.paused(), true)
  assert.equal(b.g.pausedUntil(), T0 + 30 * MIN)
  b.clock.set(T0 + 31 * MIN)
  assert.equal(b.g.paused(), false)
})

test('the last request time and the budget are saved (not urgent) and restored; spends older than 1 h drop out', () => {
  const a = setup()
  a.g.noteRequest(T0 - 2 * MIN)
  a.g.spend()
  assert.deepEqual(a.saves.at(-1), { s: { pausedUntil: null, lastRequestAt: T0 - 2 * MIN, spent: [T0], strikes: [] }, urgent: false })
  const b = setup({ pausedUntil: null, lastRequestAt: T0 - 2 * MIN, spent: [T0 - 61 * MIN, T0 - 10 * MIN] })
  assert.equal(b.g.lastRequestAt(), T0 - 2 * MIN)
  assert.equal(b.g.spentLastHour(), 1)
  assert.deepEqual(b.g.state().spent, [T0 - 10 * MIN])
})

test('a missing or broken saved state starts clean', () => {
  for (const saved of [null, undefined, { junk: 1 } as unknown as GateState]) {
    const h = setup(saved)
    assert.equal(h.g.paused(), false)
    assert.equal(h.g.lastRequestAt(), null)
    assert.equal(h.g.spentLastHour(), 0)
  }
})

test('roomAt: when the hourly count drops below a limit; null while there is room', () => {
  const { g, clock } = setup()
  assert.equal(g.roomAt(3), null)
  for (const at of [T0, T0 + MIN, T0 + 2 * MIN]) { clock.set(at); g.spend() }
  assert.equal(g.roomAt(3), T0 + 60 * MIN, 'the oldest of the 3 leaves the window')
  assert.equal(g.roomAt(2), T0 + 61 * MIN, 'room for 2 needs 2 of 3 gone')
  assert.equal(g.roomAt(4), null)
})

test('stepped pause: 15, 30, 60, then 120 min for each pause within 24 h', () => {
  const { g, clock } = setup()
  const steps: number[] = []
  let t = T0
  for (let i = 0; i < 5; i++) {
    clock.set(t)
    g.pause()
    steps.push((g.pausedUntil()! - t) / MIN)
    t = g.pausedUntil()! + MIN // the next 429 comes soon after the pause ends
  }
  assert.deepEqual(steps, [15, 30, 60, 120, 120])
})

test('stepped pause: after 24 h without a pause it starts at 15 min again', () => {
  const { g, clock } = setup()
  g.pause()
  clock.set(T0 + 20 * MIN)
  g.pause()
  assert.equal(g.pausedUntil(), T0 + 50 * MIN, 'second within 24 h: 30 min')
  clock.set(T0 + 20 * MIN + 24 * 60 * MIN + 1)
  g.pause()
  assert.equal(g.pausedUntil(), T0 + 20 * MIN + 24 * 60 * MIN + 1 + 15 * MIN, 'both earlier pauses are older than 24 h')
})

test('stepped pause: a longer Retry-After still wins', () => {
  const { g } = setup()
  g.pause(3 * 60 * MIN)
  assert.equal(g.pausedUntil(), T0 + 3 * 60 * MIN)
})

test('stepped pause: the pause count survives a restart', () => {
  const a = setup()
  a.g.pause()
  const saved = a.saves.at(-1)!.s
  const b = setup({ ...saved, pausedUntil: null })
  b.g.pause()
  assert.equal(b.g.pausedUntil(), T0 + 30 * MIN, 'the second pause of the day')
})

test('a pause for a block status (429, 403, …) calls onBlock; 5xx, network and parse pauses do not', () => {
  const blocks: number[] = []
  const g = createGate({ name: 'h', now: () => T0, log: () => {}, onBlock: (status) => blocks.push(status) })
  g.pause(undefined, 503)
  g.pause(undefined)
  assert.equal(blocks.length, 0)
  g.pause(60_000, 429)
  g.pause(undefined, 403)
  assert.deepEqual(blocks, [429, 403], 'with the status: the stop treats a 403 differently')
})
