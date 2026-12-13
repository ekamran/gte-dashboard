# GTE dashboard

A small dashboard for WordPress GTEs (General Translation Editors). Pick a locale
and see at once which WordPress core projects need translation or review, with
one-click links into translate.wordpress.org.

- **Needs work** (default tab): projects with untranslated or fuzzy strings, or
  suggestions waiting for review. Sorted with the review queue first.
- **Review / Translate / All** tabs; sortable columns; per-row data age.
- **WordPress branches**: the latest 3 release branches by default, or all
  (4.7.x and newer).
- Each non-zero count links to that filter on translate.wordpress.org.
- **Open requests** for the locale from the Polyglots site (unresolved posts), each
  with the waiting / fuzzy counts of the plugin or theme it is about.
- **Plugins and themes with waiting or fuzzy strings** (most first / oldest first). Most
  first reads every page of the list when it has at most 5 (24 projects each), one page after
  the other in the shared queue: the count and the string totals are then exact. Longer lists,
  and Oldest first, read page 1 only, and the count is a lower bound from the page count.
- **Overview totals**: waiting, fuzzy and untranslated strings of the core projects in view;
  waiting/fuzzy and remaining strings of the plugin and theme lists ("at least" when not every
  page is read).
- The **top 500** summary: how many are at the language pack level (90 %), which are
  close to it, which have suggestions waiting, and the change over 7 days. When both lists
  are empty, it shows the next 10 to work on: below 90 % by fewest strings to reach 90 %,
  then 90-99 % by fewest strings to 100 %.
- Locale shortcuts (glossary, discussions, consistency, team page, …) and a list of
  editor tools.
- A sidebar per section with counts; an overview with one card per section.
- **My list**: each person can hide the projects they do not work on (per locale, kept in
  the browser only). Hidden projects leave the table and every count.
- **Mark as done**: each open request has a button that moves it to a Done list (per locale,
  kept in this browser's localStorage). The sidebar and overview count only the waiting ones. A done
  request that gets new replies shows how many; a resolved request leaves the feed and its mark is dropped.
- **Row checkboxes**: every list (projects, requests, plugin and theme queues, top 500) has row
  checkboxes and a select-all box; Shift-click sets every row since the last clicked one. **Copy names** copies the selected project paths, one per line (`wp-themes/astra`, `meta/forums`). **Open selected** opens the selected rows in new tabs, 0.5 s apart,
  25 per press; the browser must allow pop-ups for the site, and rows it blocked stay selected. On
  Requests, selected rows can also be marked as done or as waiting in one press.
- **Recent locales**: each visited locale gets a chip below the locale picker (at most 5, kept
  in this browser only); a click switches locale and keeps the view. A visit never moves a chip; a
  new locale takes the place of the least recently used one when all 5 are taken, and × removes a
  chip. The picker stays A–Z.
- The page opens the last locale used in this browser when the URL has none; the logo
  forgets it and goes back to the start page.
- Light, dark or system colour theme; the choice is kept in the browser.
- Variants (`de/formal`, `ca-val`, …) are separate locales. A project without a
  set for the locale shows "no set", not 0 %.

## How data is fetched

Apart from the night run (below), neither loading nor using the page fetches anything upstream. Core
data refreshes when a person presses **Refresh core data**: the server refreshes the
default view (no release branch, or one of the latest three) if it is older than 6 hours
(the core lock, `CORE_LOCK_H`), and the old release branches if they are older than 24
hours (their originals do not change and their translations rarely do). A per-row button
refreshes one project if it is older than 15 minutes (`ROW_MIN_AGE_MS`; it ignores the core
lock). Row presses are limited per client IP (`cf-connecting-ip` from the local proxy): the
waits between presses are 0, 10, 20, 30 and 40 s; after the fifth press the row buttons close
for 50 s (a countdown shows it), and at most 5 projects of one IP wait or run in the queue. While
the core lock holds, the page disables Refresh core data and shows when it opens again. All
requests to translate.wordpress.org together stay at most 20 API calls (`CEILING_API_PER_5MIN`) and 5 HTML pages (`CEILING_PAGES_PER_5MIN`) in any 5 minutes, counted separately. The default view goes first. The server refreshes in the background
through one serial queue: one request at a time, at least 10 s apart (`GAP_MS`), with a
cache-busting query. One API answer holds every locale, so one GTE's refresh updates the
data for everyone. The page shows the progress and an estimate of the time left, in the
sidebar and above the projects table, and marks core data older than 15 minutes as "Old".
While a core refresh runs, the rows that wait for it are lighter, but stay usable: a run can
take half an hour, and a link always opens the live page. A panel (requests, plugin and theme
queues, top 500) is dimmed and takes no clicks while it loads, as its list is about to change;
Requests only while the request list loads, not while the plugin counts after it load. The
spinner shows the place in the shared queue and the time left.

`OWNER_IPS` (comma-separated client IPs, as `clientIp` sees them) can skip the row limit, the
core lock (default view only; old branches keep 24 h) and the panel and row minimum ages, for the
owner while developing. A request from an owner IP skips them only in dev mode (the header
`x-gte-dashboard-dev: 1`); without it, the owner sees the site as everyone does. `GET /api/me`
tells the page `{ ownerIp, dev }`: only an owner IP sees the Developer mode toggle at the top
right, and the toggle (kept in this browser as `gte-dashboard:dev`) sends the header. Anyone
behind an owner IP can use the toggle. The ceilings and `GAP_MS` still apply: those presses wait in the same queue.

After a deploy, an open page shows a notice in the bottom right corner: a new version is
available, refresh the page. The page asks `GET /api/version` (`{ version, build, changes }`,
from `package.json`, the content-hashed entry script and the last 10 releases of `CHANGELOG.md`) when the tab comes back to the front and
every 10 minutes, at most once a minute. Any new build shows the notice, also one without a
version bump. It has no close button, so an old tab does not stay old. **What changed** lists, inside the
notice, the changelog entries of the releases that the tab does not have. This endpoint sends no
request to wordpress.org.

Once a day, at 23:18 UTC (`NIGHTLY_UTC`), a night run refreshes all core data (old branches
too, cache bypassed), then every locale panel of each locale where a person pressed a panel
refresh button in the last 7 days. Opening the page does not count, and the night run does
not count either, so a locale that nobody works on drops out. The run takes one locale at a
time; if a 429 cuts a locale, it tries that locale again after the pause (3 times at most). It waits while the hourly budget has less than room for one locale plus 40 requests
for people. It gives the top 500 history one point a day. A restart after a missed run
starts it at once; a new install waits for the first scheduled time.

With `AUTO_REFRESH=1`, old core data also refreshes when a person interacts with the page
(mouse, scroll, key, touch; at most every 15 minutes): projects older than 15 minutes (old
branches: 24 hours), read through the upstream edge cache (15 minutes), so data can be up
to ~30 minutes old. Crawlers that only load the page never cause upstream requests.

Read-only mode (`READ_ONLY=1`) is the stop switch: the page stays online with the saved
data and a notice, and the service sends no request to wordpress.org. A read-only start
drops the saved refresh run and forgets the last night run, so switching it off sends nothing
at once: requests start again with a button press or the next scheduled night run.

The automatic stop: the third block (429, 401/403/407/451) from a wordpress.org host within 24
hours switches the service to read-only behavior by itself, writes `DATA_DIR/stop.json` and
logs it. The page explains it. The stop survives restarts. If all blocks in the last 24 hours
were 429s, the stop ends on its own after `STOP_HOURS` (`resumeAt` in `stop.json`; edit it to
end the stop sooner or later); the file and its block times stay. If one was a 401/403/407/451,
only the owner clears it: stop the service, delete `stop.json` and start it again.

Upstream politeness: User-Agent `gte-dashboard (+<PUBLIC_URL without https://>)`, or
`gte-dashboard (+github.com/emreerkan/gte-dashboard)` without `PUBLIC_URL`. A 429
is not retried: all requests pause. The pause grows with each pause in the last 24 hours:
15, 30, 60, then 120 minutes; after a day without one it starts at 15 minutes again. The
limit of translate.wordpress.org gets stricter after repeated 429s, so a fixed short pause
would only lead to the next one. translate.wordpress.org sends no `Retry-After` with its
429s (every one logged so far); if a longer one ever comes, it is honoured.
401/403/407/451, 5xx after retries and a non-JSON answer pause the same way. A restart
(a deploy) keeps the pause, the pause count, the gap after the last request and the
hourly budget, and continues an unfinished
refresh run unless the host is paused. 5xx is retried
after 10/30/90 s, then pauses. The request rate has a fixed ceiling
(60 s / `GAP_MS` per minute while a run is active), whatever the traffic.

translate.wordpress.org publishes no rate limit for its API. Measured: from a
residential IP, a 3 s gap caused no 429; from a datacenter IP, a 3 s gap got a 429 at
request 8, a 5 s gap at request 34, a 6 s gap at request 41, and a 10 s gap caused none
over a full run of API calls. The locale pages (HTML: waiting lists, top 500) are stricter:
at the 10 s gap, a 429 came after 12 to 13 requests in about 3.5 minutes. Answers from the edge cache count
toward the limit too (the 429 comes before the cache), so reading through the cache
does not allow a shorter gap. Raise `GAP_MS` if your host gets 429s.

The locale panels (requests, plugin and theme queues, top 500) refresh by themselves only
in one case: when a person who has used the page (a click, a key, a scroll) opens the Requests,
Plugins, Themes or Top 500 view, its panels older than 15 minutes refresh (the shown order of a
queue; both top 500 lists; for Requests only the feed, because the plugin counts cost up to 8
more requests and stay on the button), each at most once every 15 minutes. The overview stays manual.
Each panel shows its data age, is marked "Old" after 15 minutes
(requests), 1 hour (queues) or 6 hours (top 500), and has its own button that
refreshes only that panel (not again within 15 minutes, `LOCALE_MIN_AGE_MS`). Their sources are the
Polyglots RSS feed and translate.wordpress.org locale pages (HTML, no API); they
share the pause with the project refresh, and at most 120 of these requests per
host per hour are sent. All presses, from every person and locale, go into one shared
queue per host (in press order, each panel at most once); over the hourly budget the
queue waits for room instead of dropping work, and the page shows the requests ahead
and an estimate. A pause (429, block) still empties the queue. Each 429 logs how many
pages and API calls were sent in the 5, 15 and 60 minutes before it. A page whose markup
changed shows "source changed" and keeps the old data.

## Run

Requires Node 24 or newer. The server runs TypeScript natively and has no runtime
dependencies. The page (`web/`) is React + Vite + Tailwind + [shadcn/ui](https://ui.shadcn.com),
built to `dist/`, which the server serves.

```sh
npm install && npm --prefix web install
npm run build      # web/ -> dist/
npm test
npm start          # http://127.0.0.1:3030/gte-dashboard/
npm run dev:web    # page with hot reload on :5173; API calls go to npm start on :3030
```

Environment:

| Variable | Default | |
|---|---|---|
| `PORT` | `3030` | |
| `HOST` | `127.0.0.1` | |
| `AUTO_REFRESH` | off | `1`: old core data also refreshes when a person uses the page |
| `NIGHTLY_UTC` | `23:18` | night run time (UTC, `HH:MM`); `off` turns it off |
| `READ_ONLY` | off | `1`: serve the saved data only. No request goes to wordpress.org: the refresh endpoints answer 503, the buttons are hidden, the night run is off and a saved refresh run is dropped. The page explains why. Remove it and restart to go back |
| `PUBLIC_URL` | unset | the page's public address (`https://example.org/gte-dashboard`); the share preview (`og:image`) needs it; also the contact in the User-Agent |
| `DATA_DIR` | `./data` | holds `store.json` (last good answer per project), `extras.json` (locale panels) `stop.json` (block times; the automatic stop) and `state.json` (per host: pause end, last request time, extras budget; the unfinished refresh run at shutdown; panel button presses per locale; the last night run) |
| `BASE_PATH` | `/gte-dashboard` | public path prefix |
| `SLACK_BOT_TOKEN`, `SLACK_CHANNEL` | unset | both set: when the automatic stop trips or ends on its own, a Slack bot posts a notice to the channel (ID or name; the bot needs `chat:write` and must be in the channel). Put the token in a root-only `EnvironmentFile`, not in a unit file |
| `REQUEST_COUNTS` | `page` | where the Requests panel gets a plugin's counts (up to 8 plugins per press). `page`: 1 locale page per plugin (HTML: the 4 sub-projects for that locale). `api`: 4 API calls per plugin (one per sub-project; answers are shared by every locale). Themes always use the API (1 call). The HTML can change without notice: if the parser fails, that plugin shows no counts and the log has `extras: projpage:…: source changed`; set `api` and restart |
| `GAP_MS` | `10000` | pause between upstream requests; can only be raised (a host whose IP gets 429s needs more) |
| `CORE_LOCK_H` | `6` | core lock in hours: no button refreshes core data of the default view younger than this; at least 1 |
| `STOP_HOURS` | `24` | how long an automatic stop lasts when all its blocks were 429s; at least 1 |
| `CEILING_API_PER_5MIN` | `20` | most API calls to translate.wordpress.org in any 5 minutes; 1 to 20 |
| `CEILING_PAGES_PER_5MIN` | `5` | most HTML pages (`/locale/...`) from translate.wordpress.org in any 5 minutes, counted apart from API calls; 1 to 20 |

## Projects

[`projects.yaml`](projects.yaml) lists every project path. To add a release
branch, add its 4 paths at the top of the branch block and restart:

```yaml
  - path: wp/7.2.x
  - path: wp/7.2.x/cc
  - path: wp/7.2.x/admin
  - path: wp/7.2.x/admin/network
```

Labels are derived from the path; `labels:` fixes names that title case gets
wrong.

## Deploy

A single Node process: run `npm run build`, then `npm start`. The server needs
`dist/`, `src/` and `projects.yaml`; keep `DATA_DIR` on persistent storage. Put it
behind any reverse proxy and set `BASE_PATH` and `PUBLIC_URL` to match.

## Contributing

To add a project for everyone, open a pull request that changes `projects.yaml`. See
[CONTRIBUTING.md](CONTRIBUTING.md) for that, for code changes and for the rules that
keep the requests to wordpress.org polite.

## License

[MIT](LICENSE)
