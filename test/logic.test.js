import { test } from 'node:test'
import assert from 'node:assert/strict'
import { derive, listCount, queueTotals, stringTotals } from '../web/src/lib/derive.ts'
import { applyBranchFilter, branchOf, coreOldest, countTabs, filterRows, formatAge, formatEta, latestBranches, latestOnly, localeFromSearch, startLocale, hiddenFor, toggleHidden, doneFor, toggleDone, pruneDone, splitRequests, setDone, selectionState, openTabs, projectPath, namesText, rangeIds, panelBlocked, panelSource, recentFrom, visitRecent, removeRecent, RECENT_MAX, localeRefresh, queueText, activePause, autoPanels, coreLock, durationText, resumeText, rowLimitState, sortRows, unknownNote, viewDue, shortcuts, projectLink, otherLocales, queueScope } from '../web/src/lib/logic.ts'

const r = (o) => ({ path: 'x', label: 'x', state: 'ok', waiting: 0, untranslated: 0, fuzzy: 0, percent: 100, fetchedAt: 0, needsReview: false, needsTranslation: false, ...o })

const three = [
  r({ path: 'a', needsReview: true }),
  r({ path: 'b', needsTranslation: true }),
  r({ path: 'c', state: 'no-set', percent: null, waiting: null, untranslated: null, fuzzy: null }),
]

test('filterRows', () => {
  assert.equal(filterRows(three, 'work').length, 2)
  assert.deepEqual(filterRows(three, 'review').map((x) => x.path), ['a'])
  assert.deepEqual(filterRows(three, 'translate').map((x) => x.path), ['b'])
  assert.equal(filterRows(three, 'all').length, 3)
})

test('countTabs', () => {
  assert.deepEqual(countTabs(three), { work: 2, review: 1, translate: 1, all: 3 })
})

test('sortRows work order', () => {
  const rows = [
    r({ path: 'w17', waiting: 17, untranslated: 1516 }),
    r({ path: 'noset', state: 'no-set', waiting: null, untranslated: null, fuzzy: null, percent: null }),
    r({ path: 'w483', waiting: 483, untranslated: 1266 }),
    r({ path: 'w0', waiting: 0, untranslated: 1526 }),
  ]
  assert.deepEqual(sortRows(rows, 'work', 'desc').map((x) => x.path), ['w483', 'w17', 'w0', 'noset'])
  assert.equal(rows[0].path, 'w17', 'input not mutated')
})

test('sortRows keeps no-set, loading and error last on percent asc', () => {
  const rows = [
    r({ path: 'load', state: 'loading', percent: null }),
    r({ path: 'p90', percent: 90 }),
    r({ path: 'noset', state: 'no-set', percent: null }),
    r({ path: 'p10', percent: 10 }),
  ]
  const out = sortRows(rows, 'percent', 'asc').map((x) => x.path)
  assert.deepEqual(out.slice(0, 2), ['p10', 'p90'])
  assert.deepEqual(new Set(out.slice(2)), new Set(['load', 'noset']))
  assert.deepEqual(sortRows(rows, 'percent', 'desc').map((x) => x.path).slice(0, 2), ['p90', 'p10'])
})

test('sortRows by label and age', () => {
  const rows = [r({ path: '1', label: 'b', fetchedAt: 10 }), r({ path: '2', label: 'a', fetchedAt: 5 })]
  assert.deepEqual(sortRows(rows, 'label', 'asc').map((x) => x.label), ['a', 'b'])
  assert.deepEqual(sortRows(rows, 'age', 'desc').map((x) => x.path), ['2', '1'], 'oldest first')
})

test('formatAge', () => {
  assert.equal(formatAge(30_000), 'now')
  assert.equal(formatAge(180_000), '3m')
  assert.equal(formatAge(7_200_000), '2h')
  assert.equal(formatAge(432_000_000), '5d')
})

test('localeFromSearch', () => {
  assert.equal(localeFromSearch('?locale=de%2Fformal'), 'de/formal')
  assert.equal(localeFromSearch('?locale=tr&tab=review'), 'tr')
  assert.equal(localeFromSearch(''), null)
})

test('startLocale: the URL wins, else the stored locale', () => {
  assert.equal(startLocale('?locale=tr', 'de/formal'), 'tr')
  assert.equal(startLocale('', 'de/formal'), 'de/formal')
  assert.equal(startLocale('?view=core', 'pt-br'), 'pt-br')
  assert.equal(startLocale('', null), null)
})

test('startLocale ignores a stored value that is not a locale slug', () => {
  assert.equal(startLocale('', ''), null)
  assert.equal(startLocale('', '<script>'), null)
  assert.equal(startLocale('', 'x'.repeat(50)), null)
})

test('branchOf', () => {
  assert.equal(branchOf('wp/7.1.x/admin'), '7.1.x')
  assert.equal(branchOf('wp/4.7.x'), '4.7.x')
  assert.equal(branchOf('wp/dev'), null)
  assert.equal(branchOf('meta/forums'), null)
})

test('latestBranches', () => {
  assert.deepEqual(latestBranches(['wp/4.7.x', 'wp/7.1.x/cc', 'wp/7.0.x', 'wp/6.10.x', 'wp/6.9.x', 'wp/dev']), ['7.1.x', '7.0.x', '6.10.x'])
})

test('applyBranchFilter', () => {
  const rows = ['wp/7.1.x/admin', 'wp/dev', 'meta/forums', 'wp/6.9.x'].map((path) => r({ path }))
  assert.deepEqual(applyBranchFilter(rows, 'latest', ['7.1.x']).map((x) => x.path), ['wp/7.1.x/admin', 'wp/dev', 'meta/forums'])
  assert.equal(applyBranchFilter(rows, 'all', ['7.1.x']).length, 4)
})

test('latestOnly: an older answer that arrives late is ignored', () => {
  const l = latestOnly()
  const first = l.next() // request for locale A
  const second = l.next() // user switched to locale B
  assert.equal(l.isCurrent(second), true)
  assert.equal(l.isCurrent(first), false, 'A arrives after B was requested: drop it')
})

test('unknownNote: rows without data are never reported as "nothing to do"', () => {
  const rows = [r({ path: 'a' }), r({ path: 'b', state: 'loading' }), r({ path: 'c', state: 'error', error: 'HTTP 429' }), r({ path: 'd', state: 'no-set' })]
  assert.equal(unknownNote(rows), '2 projects have no data yet; they may also need work.')
  assert.equal(unknownNote([r({ path: 'b', state: 'loading' })]), '1 project has no data yet; it may also need work.')
  assert.equal(unknownNote([r({ path: 'a' }), r({ path: 'd', state: 'no-set' })]), null)
})

test('viewDue: the first interaction asks for a refresh, then at most once per 15 min', () => {
  const every = 900_000
  assert.equal(viewDue(null, 1_000, every), true)
  assert.equal(viewDue(1_000, 1_000 + every - 1, every), false)
  assert.equal(viewDue(1_000, 1_000 + every, every), true)
})

test('shortcuts: locale links for a default set and a variant', () => {
  const tr = shortcuts('tr', 'tr_TR')
  assert.deepEqual(tr.slice(0, 2).map((s) => s.label), ['All projects', 'Open requests'])
  const by = Object.fromEntries(tr.map((s) => [s.label, s.href]))
  assert.equal(by['All projects'], 'https://translate.wordpress.org/locale/tr/default/')
  assert.equal(by['Plugins waiting'], 'https://translate.wordpress.org/locale/tr/default/wp-plugins/?filter=strings-waiting-and-fuzzy')
  assert.equal(by['Themes waiting'], 'https://translate.wordpress.org/locale/tr/default/wp-themes/?filter=strings-waiting-and-fuzzy')
  assert.equal(by['Top 500 plugins'], 'https://translate.wordpress.org/locale/tr/default/stats/plugins/')
  assert.equal(by['Top 500 themes'], 'https://translate.wordpress.org/locale/tr/default/stats/themes/')
  assert.equal(by['Open requests'], 'https://make.wordpress.org/polyglots/tag/tr_TR/?resolved=unresolved')
  assert.equal(by.Discussions, 'https://translate.wordpress.org/locale/tr/default/discussions/')
  assert.equal(by.Glossary, 'https://translate.wordpress.org/locale/tr/default/glossary/')
  assert.equal(by.Consistency, 'https://translate.wordpress.org/consistency/?set=tr%2Fdefault')
  assert.equal(by['Locale team'], 'https://make.wordpress.org/polyglots/teams/?locale=tr_TR')
  const de = Object.fromEntries(shortcuts('de/formal', 'de_DE_formal').map((s) => [s.label, s.href]))
  assert.equal(de.Glossary, 'https://translate.wordpress.org/locale/de/formal/glossary/')
  const none = shortcuts('xx', null).map((s) => s.label)
  assert.ok(!none.includes('Open requests') && !none.includes('Locale team'))
})

test('projectLink and otherLocales', () => {
  assert.equal(projectLink('de/formal', { type: 'plugins', slug: 'akismet' }), 'https://translate.wordpress.org/locale/de/formal/wp-plugins/akismet/')
  assert.deepEqual(otherLocales(['el', 'tr_TR', 'es_ES'], 'tr_TR'), ['el', 'es_ES'])
})

test('formatEta rounds up to whole minutes', () => {
  assert.equal(formatEta(0), 'less than 1 min left')
  assert.equal(formatEta(59_000), 'less than 1 min left')
  assert.equal(formatEta(60_000), 'about 1 min left')
  assert.equal(formatEta(61_000), 'about 2 min left')
  assert.equal(formatEta(714_000), 'about 12 min left')
})

test('coreOldest: oldest fetch time in the default view (old branches refresh once a day)', () => {
  const rows = [
    { path: 'wp/dev', fetchedAt: 500 },
    { path: 'wp/7.0.x', fetchedAt: 400 },
    { path: 'wp/6.9.x', fetchedAt: 300 },
    { path: 'wp/6.8.x', fetchedAt: 200 },
    { path: 'wp/4.7.x/admin', fetchedAt: 1 },
    { path: 'meta/forums', fetchedAt: null },
  ]
  assert.equal(coreOldest(rows), 200)
  assert.equal(coreOldest([{ path: 'wp/dev', fetchedAt: null }]), null)
})

test('hiddenFor: the hidden paths of one locale; bad stored data gives none', () => {
  assert.deepEqual(hiddenFor({ sv: ['meta/wordcamp'], tr: ['wp/dev/cc'] }, 'sv'), ['meta/wordcamp'])
  assert.deepEqual(hiddenFor({ sv: ['meta/wordcamp'] }, 'tr'), [])
  for (const bad of [null, 'x', [], { sv: 'meta/wordcamp' }, { sv: [1, 'meta/wordcamp'] }]) {
    assert.deepEqual(hiddenFor(bad, 'sv'), Array.isArray(bad?.sv) ? ['meta/wordcamp'] : [], JSON.stringify(bad))
  }
})

test('toggleHidden: adds or removes one path for one locale, drops empty locales, keeps the others', () => {
  const a = toggleHidden({ tr: ['wp/dev/cc'] }, 'sv', 'meta/wordcamp')
  assert.deepEqual(a, { tr: ['wp/dev/cc'], sv: ['meta/wordcamp'] })
  const b = toggleHidden(a, 'sv', 'meta/openverse')
  assert.deepEqual(b.sv, ['meta/openverse', 'meta/wordcamp'])
  assert.deepEqual(toggleHidden(toggleHidden(b, 'sv', 'meta/openverse'), 'sv', 'meta/wordcamp'), { tr: ['wp/dev/cc'] })
  assert.deepEqual(toggleHidden(null, 'sv', 'meta/wordcamp'), { sv: ['meta/wordcamp'] })
})

test('derive leaves hidden projects out of the rows and the counts', () => {
  const row = (path, waiting) => ({ path, label: path, state: 'ok', percent: 90, waiting, untranslated: 0, fuzzy: 0, needsReview: waiting > 0, needsTranslation: false })
  const status = { rows: [row('meta/wordcamp', 5), row('meta/forums', 2), row('wp/dev', 0)] }
  const all = derive(status, null, 'all', 'most')
  const mine = derive(status, null, 'all', 'most', ['meta/wordcamp'])
  assert.equal(all.tabs.work, 2)
  assert.equal(mine.tabs.work, 1)
  assert.deepEqual(mine.rows.map((r) => r.path), ['meta/forums', 'wp/dev'])
  assert.equal(mine.hidden, 1)
})

test('localeRefresh: the state of the Refresh locale data button', () => {
  const now = 1_800_000_000_000
  const panel = (ageMs, pending = false) => ({ data: [], fetchedAt: ageMs === null ? null : now - ageMs, error: null, maxAge: 3_600_000, pending })
  const extras = (ages, over = {}) => ({
    requests: panel(ages[0]),
    waiting: { plugins: { most: panel(ages[1]), oldest: panel(ages[1]) }, themes: { most: panel(ages[1]), oldest: panel(ages[1]) } },
    top: { plugins: panel(ages[2]), themes: panel(ages[2]) },
    pausedUntil: null,
    ...over,
  })
  assert.deepEqual(localeRefresh(null, now), { pending: false, disabled: true, old: false, why: 'Loading…' })
  assert.deepEqual(localeRefresh(extras([null, null, null]), now), { pending: false, disabled: false, old: true, why: 'Load requests, plugins, themes and top 500 for this locale' })
  assert.deepEqual(localeRefresh(extras([60_000, 60_000, 60_000]), now), { pending: false, disabled: true, old: false, why: 'Updated less than 2 minutes ago' })
  assert.equal(localeRefresh(extras([60_000, 7_200_000, 60_000]), now).disabled, false, 'one old panel is enough')
  assert.equal(localeRefresh(extras([60_000, 7_200_000, 60_000]), now).old, true)
  const busy = extras([null, null, null])
  busy.top.themes.pending = true
  assert.deepEqual(localeRefresh(busy, now), { pending: true, disabled: true, old: true, why: 'Loading…' })
  assert.equal(localeRefresh(extras([null, null, null], { pausedUntil: now + 1 }), now).disabled, true)
  assert.equal(localeRefresh(extras([null, null, null], { requests: null }), now).disabled, false, 'a locale without a requests panel')
})

test('queueText: the locale queue line under the button', () => {
  assert.equal(queueText(null), null)
  assert.equal(queueText({ ahead: 0, etaMs: 60_000 }), 'Loading · about 1 min left')
  assert.equal(queueText({ ahead: 1, etaMs: 150_000 }), 'Queued · 1 request ahead · about 3 min left')
  assert.equal(queueText({ ahead: 14, etaMs: 30_000 }), 'Queued · 14 requests ahead · less than 1 min left')
})

test('activePause: one pause for the whole page, the later of status and extras; past ones do not count', () => {
  const now = 1_800_000_000_000
  assert.equal(activePause(null, null, now), null)
  assert.equal(activePause(now + 60_000, null, now), now + 60_000, 'a pause seen only by the core status')
  assert.equal(activePause(null, now + 60_000, now), now + 60_000, 'a pause seen only by the panels')
  assert.equal(activePause(now + 60_000, now + 120_000, now), now + 120_000)
  assert.equal(activePause(now - 1, now - 5, now), null, 'an ended pause is no pause')
  assert.equal(activePause(undefined, now - 1, now), null)
})

test('durationText: minutes under an hour, else hours', () => {
  assert.equal(durationText(120_000), '2 minutes')
  assert.equal(durationText(60_000), '1 minute')
  assert.equal(durationText(3_600_000), '1 hour')
  assert.equal(durationText(21_600_000), '6 hours')
})

test('localeRefresh: the server min age (minAgeMs) decides when the button opens', () => {
  const now = 1_800_000_000_000
  const panel = (ageMs) => ({ data: [], fetchedAt: now - ageMs, error: null, maxAge: 900_000, pending: false })
  const x = (age) => ({ requests: panel(age), waiting: { plugins: { most: panel(age), oldest: panel(age) }, themes: { most: panel(age), oldest: panel(age) } }, top: { plugins: panel(age), themes: panel(age) }, pausedUntil: null, minAgeMs: 3_600_000 })
  assert.deepEqual(localeRefresh(x(1_800_000), now), { pending: false, disabled: true, old: true, why: 'Updated less than 1 hour ago' })
  assert.equal(localeRefresh(x(3_700_000), now).disabled, false)
})

test('coreLock: the Refresh core data button opens when a default-view project is older than the lock', () => {
  const now = 1_800_000_000_000
  const H = 3_600_000
  const rows = (ages) => ages.map(([path, age]) => ({ path, fetchedAt: age === null ? null : now - age }))
  assert.deepEqual(coreLock(rows([['wp/dev', 2 * H], ['wp/6.9.x', 3 * H]]), 6 * H, now), { locked: true, until: now + 3 * H })
  assert.deepEqual(coreLock(rows([['wp/dev', 2 * H], ['wp/6.9.x', 7 * H]]), 6 * H, now), { locked: false, until: null })
  assert.deepEqual(coreLock(rows([['wp/dev', null]]), 6 * H, now), { locked: false, until: null }, 'no data yet')
  assert.deepEqual(coreLock(rows([['wp/dev', 2 * H]]), null, now), { locked: false, until: null }, 'an old server without minAgeMs')
})

test('rowLimitState: row buttons per IP, with a countdown', () => {
  const now = 1_800_000_000_000
  assert.deepEqual(rowLimitState(null, now), { locked: false, text: null })
  assert.deepEqual(rowLimitState({ used: 0, max: 5, nextAt: null, pending: 0 }, now), { locked: false, text: null })
  assert.deepEqual(rowLimitState({ used: 2, max: 5, nextAt: now + 18_000, pending: 2 }, now), { locked: true, text: 'Your row refreshes: 2 of 5 · next in 0:18' })
  assert.deepEqual(rowLimitState({ used: 2, max: 5, nextAt: null, pending: 1 }, now), { locked: false, text: 'Your row refreshes: 2 of 5' })
  assert.deepEqual(rowLimitState({ used: 5, max: 5, nextAt: now + 42_000, pending: 3 }, now), { locked: true, text: 'You used 5 of 5 row refreshes · the buttons open again in 0:42' })
  assert.deepEqual(rowLimitState({ used: 0, max: 5, nextAt: null, pending: 5 }, now), { locked: true, text: '5 of your requests are in the queue · the buttons open again when one is done' })
  assert.deepEqual(rowLimitState({ used: 3, max: 5, nextAt: now - 1, pending: 0 }, now), { locked: false, text: 'Your row refreshes: 3 of 5' }, 'a past nextAt is no wait')
})

test('autoPanels: the old panels of the open view, not pending, at most once an hour per panel', () => {
  const now = 1_800_000_000_000
  const H = 3_600_000
  const panel = (age, maxAge, pending = false) => ({ data: [], fetchedAt: age === null ? null : now - age, error: null, maxAge, pending })
  const x = {
    requests: panel(5 * H, 900_000),
    waiting: { plugins: { most: panel(2 * H, H), oldest: panel(10_000, H) }, themes: { most: panel(null, H), oldest: panel(2 * H, H, true) } },
    top: { plugins: panel(7 * H, 6 * H), themes: panel(5 * H, 6 * H) },
    pausedUntil: null,
  }
  const tried = new Map()
  assert.deepEqual(autoPanels('plugins', 'most', x, now, tried), ['waiting:plugins:most'])
  assert.deepEqual(autoPanels('plugins', 'oldest', x, now, tried), [], 'young')
  assert.deepEqual(autoPanels('themes', 'most', x, now, tried), ['waiting:themes:most'], 'never loaded')
  assert.deepEqual(autoPanels('themes', 'oldest', x, now, tried), [], 'pending')
  assert.deepEqual(autoPanels('top', 'most', x, now, tried), ['stats:plugins'])
  assert.deepEqual(autoPanels('requests', 'most', x, now, tried), ['requests:feed'], 'requests: the feed only')
  for (const v of ['overview', 'core', 'links']) assert.deepEqual(autoPanels(v, 'most', x, now, tried), [], v)
  tried.set('waiting:plugins:most', now - 10 * 60_000)
  assert.deepEqual(autoPanels('plugins', 'most', x, now, tried), [], 'tried 10 min ago')
  tried.set('waiting:plugins:most', now - 16 * 60_000)
  assert.deepEqual(autoPanels('plugins', 'most', x, now, tried), ['waiting:plugins:most'])
  assert.deepEqual(autoPanels('plugins', 'most', { ...x, pausedUntil: now + 1 }, now, new Map()), [], 'paused')
  assert.deepEqual(autoPanels('plugins', 'most', null, now, new Map()), [])
})

test('autoPanels: with the server min age, a panel refreshes once it is older than that, not only when Old', () => {
  const now = 1_800_000_000_000
  const M = 60_000
  const panel = (age, maxAge) => ({ data: [], fetchedAt: now - age, error: null, maxAge, pending: false })
  const x = {
    minAgeMs: 15 * M,
    requests: null,
    waiting: { plugins: { most: panel(16 * M, 60 * M), oldest: panel(10 * M, 60 * M) }, themes: { most: panel(16 * M, 60 * M), oldest: panel(16 * M, 60 * M) } },
    top: { plugins: panel(50 * M, 360 * M), themes: panel(14 * M, 360 * M) },
    pausedUntil: null,
  }
  assert.deepEqual(autoPanels('themes', 'most', x, now, new Map()), ['waiting:themes:most'])
  assert.deepEqual(autoPanels('plugins', 'oldest', x, now, new Map()), [])
  assert.deepEqual(autoPanels('top', 'most', x, now, new Map()), ['stats:plugins'])
  assert.deepEqual(autoPanels('requests', 'most', x, now, new Map()), [], 'a locale without a requests panel')
})

test('listCount: exact on one page, a lower bound when paged, at most 100+', () => {
  assert.equal(listCount(null, null), null)
  assert.equal(listCount(7, 1), '7')
  assert.equal(listCount(24, 1), '24')
  assert.equal(listCount(24, 2), '24+')
  assert.equal(listCount(24, 4), '72+')
  assert.equal(listCount(24, 5), '96+')
  assert.equal(listCount(24, 6), '100+')
  assert.equal(listCount(24, 48), '100+')
  assert.equal(listCount(24, null), '24+', 'saved before page counts: a full page may have more')
  assert.equal(listCount(20, null), '20')
})

const req = (link, comments = 0) => ({ title: link, link, date: 0, author: 'a', comments, locales: ['tr_TR'], projects: [], counts: [] })

test('toggleDone: marks a request done for one locale with its comment count, a second press undoes it', () => {
  const a = toggleDone(null, 'tr', 'https://x/1', 2, 1000)
  assert.deepEqual(a, { tr: { 'https://x/1': { at: 1000, comments: 2 } } })
  assert.deepEqual(doneFor(a, 'tr'), { 'https://x/1': { at: 1000, comments: 2 } })
  assert.deepEqual(doneFor(a, 'de'), {})
  assert.deepEqual(toggleDone(a, 'tr', 'https://x/1', 2, 2000), {}, 'a locale with nothing done is dropped')
})

test('doneFor: bad stored values are no marks', () => {
  for (const v of [null, 'x', [], { tr: 'x' }, { tr: [] }]) assert.deepEqual(doneFor(v, 'tr'), {}, JSON.stringify(v))
  assert.deepEqual(doneFor({ tr: { a: { at: 1, comments: 0 }, b: 'x', c: { at: 'x' } } }, 'tr'), { a: { at: 1, comments: 0 } })
})

test('pruneDone: forgets marks of requests that are no longer open, for that locale only', () => {
  const s = { tr: { 'https://x/1': { at: 1, comments: 0 }, 'https://x/2': { at: 1, comments: 0 } }, de: { 'https://x/9': { at: 1, comments: 0 } } }
  assert.deepEqual(pruneDone(s, 'tr', ['https://x/2', 'https://x/3']), { tr: { 'https://x/2': { at: 1, comments: 0 } }, de: s.de })
  assert.deepEqual(pruneDone(s, 'tr', []), { de: s.de })
  assert.equal(pruneDone(s, 'tr', ['https://x/1', 'https://x/2']), s, 'unchanged: the same object')
})

test('splitRequests: waiting first, then done; a new reply after done is flagged', () => {
  const marks = { 'https://x/2': { at: 1, comments: 1 }, 'https://x/3': { at: 1, comments: 4 } }
  const s = splitRequests([req('https://x/1'), req('https://x/2', 3), req('https://x/3', 4)], marks)
  assert.deepEqual(s.waiting.map((r) => r.link), ['https://x/1'])
  assert.deepEqual(s.done.map((r) => [r.link, r.newReplies]), [['https://x/2', 2], ['https://x/3', 0]])
})

test('derive counts only the requests that are not done', () => {
  const extras = { requests: { data: [req('https://x/1'), req('https://x/2', 1), req('https://x/3')] }, waiting: { plugins: { most: { data: null } }, themes: { most: { data: null } } } }
  const x = derive(null, extras, 'all', 'most', [], { 'https://x/1': { at: 1, comments: 0 } })
  assert.deepEqual(x.requests, { open: 2, noReply: 1, done: 1 })
})

test('setDone: marks several requests done or waiting at once; a mark keeps its first time', () => {
  const a = setDone(null, 'tr', [{ link: 'a', comments: 1 }, { link: 'b', comments: 0 }], true, 100)
  assert.deepEqual(a, { tr: { a: { at: 100, comments: 1 }, b: { at: 100, comments: 0 } } })
  assert.deepEqual(setDone(a, 'tr', [{ link: 'a', comments: 5 }], true, 200).tr.a, { at: 100, comments: 1 })
  assert.deepEqual(setDone(a, 'tr', [{ link: 'a', comments: 1 }], false, 300), { tr: { b: { at: 100, comments: 0 } } })
  assert.deepEqual(setDone(a, 'tr', [{ link: 'a', comments: 1 }, { link: 'b', comments: 0 }], false, 300), {})
})

test('selectionState: the header checkbox for a list', () => {
  assert.equal(selectionState([], new Set()), false)
  assert.equal(selectionState(['a', 'b'], new Set()), false)
  assert.equal(selectionState(['a', 'b'], new Set(['a'])), 'indeterminate')
  assert.equal(selectionState(['a', 'b'], new Set(['a', 'b', 'z'])), true)
})

test('openTabs: one tab per URL with a pause between; blocked tabs are counted', async () => {
  const opened = []
  const sleeps = []
  const progress = []
  const r = await openTabs(['u1', 'u2', 'u3'], {
    open: (u) => { opened.push(u); return u === 'u1' ? {} : null },
    sleep: async (ms) => { sleeps.push(ms) },
    intervalMs: 500,
    onProgress: (done, total) => progress.push(`${done}/${total}`),
  })
  assert.deepEqual(opened, ['u1', 'u2', 'u3'])
  assert.deepEqual(sleeps, [500, 500], 'no pause before the first or after the last')
  assert.deepEqual(r, { opened: 1, blocked: 2, cancelled: false, left: ['u2', 'u3'] })
  assert.deepEqual(progress, ['1/3', '2/3', '3/3'])
})

test('openTabs: a cancel stops before the next tab', async () => {
  let stop = false
  const opened = []
  const r = await openTabs(['u1', 'u2', 'u3'], { open: (u) => { opened.push(u); stop = true; return {} }, sleep: async () => {}, intervalMs: 1, cancelled: () => stop })
  assert.deepEqual(opened, ['u1'])
  assert.deepEqual(r, { opened: 1, blocked: 0, cancelled: true, left: ['u2', 'u3'] })
})

test('projectPath: the project path of a plugin or theme', () => {
  assert.equal(projectPath({ type: 'plugins', slug: 'akismet' }), 'wp-plugins/akismet')
  assert.equal(projectPath({ type: 'themes', slug: 'twentytwentyfive' }), 'wp-themes/twentytwentyfive')
})

test('namesText: one name per line, in list order, no duplicates or blanks', () => {
  assert.equal(namesText(['wp-themes/a', null, 'wp-themes/b', 'wp-themes/a']), 'wp-themes/a\nwp-themes/b')
  assert.equal(namesText([]), '')
})

test('rangeIds: the rows from the anchor to the clicked row, in either direction', () => {
  const ids = ['a', 'b', 'c', 'd', 'e']
  assert.deepEqual(rangeIds(ids, 'b', 'd'), ['b', 'c', 'd'])
  assert.deepEqual(rangeIds(ids, 'd', 'b'), ['b', 'c', 'd'])
  assert.deepEqual(rangeIds(ids, 'c', 'c'), ['c'])
  assert.deepEqual(rangeIds(ids, null, 'c'), ['c'], 'no anchor: the clicked row only')
  assert.deepEqual(rangeIds(ids, 'gone', 'c'), ['c'], 'anchor no longer shown: the clicked row only')
})

test('panelBlocked: a loading panel blocks; requests only while the list loads, not the plugin counts', () => {
  const p = (o) => ({ data: [], fetchedAt: 1, error: null, maxAge: 1, pending: false, ...o })
  assert.equal(panelBlocked(null), false)
  assert.equal(panelBlocked(p({})), false)
  assert.equal(panelBlocked(p({ pending: true })), true)
  assert.equal(panelBlocked(p({ pending: true, listPending: false })), false, 'only the plugin counts are loading')
  assert.equal(panelBlocked(p({ pending: true, listPending: true })), true)
})

test('panelSource: the page each panel shows data from', () => {
  assert.equal(panelSource('tr', { kind: 'core' }), 'https://translate.wordpress.org/locale/tr/default/')
  assert.equal(panelSource('de/formal', { kind: 'waiting', type: 'plugins', order: 'most' }), 'https://translate.wordpress.org/locale/de/formal/wp-plugins/?filter=strings-waiting-and-fuzzy')
  assert.equal(panelSource('tr', { kind: 'waiting', type: 'themes', order: 'oldest' }), 'https://translate.wordpress.org/locale/tr/default/wp-themes/?filter=strings-waiting-and-fuzzy-by-modified-date-asc')
  assert.equal(panelSource('tr', { kind: 'top', type: 'plugins' }), 'https://translate.wordpress.org/locale/tr/default/stats/plugins/')
  assert.equal(panelSource('tr', { kind: 'requests', wpLocale: 'tr_TR' }), 'https://make.wordpress.org/polyglots/tag/tr_TR/?resolved=unresolved')
  assert.equal(panelSource('tr', { kind: 'requests', wpLocale: null }), null)
})

test('recentFrom: clean entries of known locales, at most 5', () => {
  assert.deepEqual(recentFrom(null), [])
  assert.deepEqual(recentFrom([{ key: 'tr', at: 1 }, { key: 'tr', at: 2 }, 'x', { key: '', at: 3 }, { key: 'hi' }]), [{ key: 'tr', at: 1 }])
  assert.deepEqual(recentFrom([{ key: 'tr', at: 1 }, { key: 'gone', at: 2 }], ['tr']), [{ key: 'tr', at: 1 }])
  assert.equal(recentFrom(Array.from({ length: 7 }, (_, i) => ({ key: `l${i}`, at: i }))).length, 5)
})

test('visitRecent: new locales go at the end; a visit never moves a chip; when full, the least recently used place is reused', () => {
  assert.equal(RECENT_MAX, 5)
  let r = []
  for (const [k, t] of [['a', 1], ['b', 2], ['c', 3]]) r = visitRecent(r, k, t)
  assert.deepEqual(r.map((x) => x.key), ['a', 'b', 'c'])
  r = visitRecent(r, 'a', 4)
  assert.deepEqual(r.map((x) => x.key), ['a', 'b', 'c'], 'a known locale keeps its place')
  assert.equal(r[0].at, 4)
  r = visitRecent(visitRecent(r, 'd', 5), 'e', 6)
  r = visitRecent(r, 'f', 7)
  assert.deepEqual(r.map((x) => x.key), ['a', 'f', 'c', 'd', 'e'], 'b (used at 2) gives its place to f')
  assert.deepEqual(removeRecent(r, 'c').map((x) => x.key), ['a', 'f', 'd', 'e'])
})

test('listCount: exact when every page is loaded (Most first follows up to 5 pages)', () => {
  assert.equal(listCount(113, 5, 5), '113')
  assert.equal(listCount(30, 2, 2), '30')
  assert.equal(listCount(48, 5, 2), '96+', 'pages still loading: the full pages before the last one')
  assert.equal(listCount(24, 6, 1), '100+')
})

test('stringTotals: waiting, fuzzy and untranslated of the core rows', () => {
  const row = (waiting, fuzzy, untranslated) => ({ path: 'p', waiting, fuzzy, untranslated })
  assert.deepEqual(stringTotals([row(2, 1, 10), row(3, null, 0), row(null, 4, 5)]), { waiting: 5, fuzzy: 5, untranslated: 15 })
  assert.deepEqual(stringTotals([]), { waiting: 0, fuzzy: 0, untranslated: 0 })
})

test('queueTotals: waiting/fuzzy and remaining of the cards; exact only when every page is loaded', () => {
  const card = (waitingFuzzy, remaining) => ({ type: 'plugins', slug: 's', name: 's', waitingFuzzy, remaining, percent: 0 })
  const cards = [card(3, 10), card(2, 0)]
  assert.equal(queueTotals(null), null)
  assert.deepEqual(queueTotals({ data: cards, pages: 2, loaded: 2 }), { waitingFuzzy: 5, remaining: 10, exact: true })
  assert.deepEqual(queueTotals({ data: cards, pages: 6, loaded: 1 }), { waitingFuzzy: 5, remaining: 10, exact: false })
  assert.deepEqual(queueTotals({ data: cards, pages: null, loaded: null }), { waitingFuzzy: 5, remaining: 10, exact: true }, 'saved before page counts: less than a full page')
  assert.equal(queueTotals({ data: Array(24).fill(card(1, 1)), pages: null, loaded: null }).exact, false, 'a full page may have more')
  assert.equal(queueTotals({ data: [], pages: 1, loaded: null }).exact, true, 'saved before loaded counts: one page is all')
  assert.equal(queueTotals({ data: cards, pages: 3, loaded: null }).exact, false)
})

test('derive: the plugin count and totals come from Most first (all its pages), whatever the order', () => {
  const card = (slug) => ({ type: 'plugins', slug, name: slug, waitingFuzzy: 1, remaining: 2, percent: 0 })
  const most = { data: Array.from({ length: 30 }, (_, i) => card(`m${i}`)), pages: 2, loaded: 2 }
  const oldest = { data: Array.from({ length: 24 }, (_, i) => card(`o${i}`)), pages: 2, loaded: 1 }
  const empty = { data: null, pages: null, loaded: null }
  const x = derive(null, { requests: null, waiting: { plugins: { most, oldest }, themes: { most: empty, oldest: empty } } }, 'all', 'oldest')
  assert.equal(x.plugins, '30')
  assert.deepEqual(x.pluginTotals, { waitingFuzzy: 30, remaining: 60, exact: true })
  assert.equal(x.themes, null)
  const y = derive(null, { requests: null, waiting: { plugins: { most: empty, oldest }, themes: { most: empty, oldest: empty } } }, 'all', 'oldest')
  assert.equal(y.plugins, '24+', 'no Most first data yet: the shown order')
})

test('queueScope: which pages of the list the table shows', () => {
  assert.equal(queueScope(null, 'plugins', 'most'), "The locale's plugins list on translate.wordpress.org.")
  assert.equal(queueScope({ pages: 1, loaded: 1, pending: false }, 'plugins', 'most'), "The locale's plugins list on translate.wordpress.org (1 page).")
  assert.equal(queueScope({ pages: 3, loaded: 3, pending: false }, 'themes', 'most'), "All 3 pages of the locale's themes list on translate.wordpress.org.")
  assert.equal(queueScope({ pages: 4, loaded: 2, pending: true }, 'plugins', 'most'), "Pages 1-2 of 4 of the locale's plugins list on translate.wordpress.org. Loading the next page…")
  assert.equal(queueScope({ pages: 4, loaded: 2, pending: false }, 'plugins', 'most'), "Pages 1-2 of 4 of the locale's plugins list on translate.wordpress.org.")
  assert.equal(queueScope({ pages: 48, loaded: 1, pending: false }, 'plugins', 'most'), "Page 1 of 48 of the locale's plugins list on translate.wordpress.org. Up to 5 pages are read in full.")
  assert.equal(queueScope({ pages: 3, loaded: 1, pending: false }, 'plugins', 'oldest'), "Page 1 of 3 of the locale's plugins list on translate.wordpress.org. Oldest first reads only page 1; Most first reads up to 5 pages.")
})

test('resumeText: when an automatic stop ends; null means the maintainer clears it', () => {
  const now = 1_800_000_000_000
  assert.equal(resumeText(null, now, () => 'x'), 'The maintainer will check it before refresh comes back.')
  assert.equal(resumeText(now + 5 * 3_600_000, now, () => 'Sun 18:30'), 'Refresh comes back on its own at Sun 18:30, in about 5 hours.')
  assert.equal(resumeText(now + 20 * 60_000, now, () => 'Sun 18:30'), 'Refresh comes back on its own at Sun 18:30, in about 20 minutes.')
  assert.equal(resumeText(now - 1000, now, () => 'Sun 18:30'), 'Refresh comes back on its own in a moment.')
})
