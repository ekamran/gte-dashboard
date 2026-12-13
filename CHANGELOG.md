# Changelog

All notable changes to this project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).
Commit messages follow [Conventional Commits](https://www.conventionalcommits.org/en/v1.0.0/).
Versions before 0.8.0 were assigned afterwards, to group the history into meaningful steps.

## [Unreleased]

## [0.14.0] - 2026-12-13

### Added

- The automatic stop ends on its own after `STOP_HOURS` (default 24) when all its blocks were 429s. `stop.json` keeps the block times and gets `resumeAt`. With a 403 (or 401/407/451) among the blocks, the owner still clears it by hand.
- The stop banner says when refresh comes back. Slack gets a notice when refresh comes back on its own.

## [0.13.0] - 2026-12-13

### Changed

- The ceiling counts API calls and HTML pages separately: at most 20 API calls (`CEILING_API_PER_5MIN`) and 5 pages (`CEILING_PAGES_PER_5MIN`) in any 5 minutes, each 1 to 20. A 429 came on the 3rd page after 17 hours without requests, so pages need a stricter limit. `CEILING_PER_5MIN` is gone.

## [0.12.1] - 2026-12-12

### Fixed

- New-version notice: the open page kept checking only until the first notice. After a second deploy it still showed the first one. It now updates to the newest version, and What changed lists every release the page does not have.

## [0.12.0] - 2026-12-12

### Added

- `CORE_LOCK_H` (default 6, at least 1) and `CEILING_PER_5MIN` (default 20, can only be lowered) environment variables: a host changes the core lock and the ceiling without a new release.

### Changed

- The global ceiling is 20 requests in 5 minutes (was 25): 429s came at 21 and at 25.

## [0.11.1] - 2026-12-12

### Changed

- Core lock is 6 hours again (was 4 hours).

### Fixed

- A project that got an HTTP 429 moved to the end of the next run, so it kept its old data for days and set "Core data: oldest". It now keeps its place and the next run retries it first.

## [0.11.0] - 2026-12-11

### Changed

- New-version notice: What changed lists the changes inside the notice, only for the releases that the open page does not have. It no longer opens the changelog on GitHub.

## [0.10.0] - 2026-12-11

### Added

- Projects: Playground (`meta/playground`).

## [0.9.0] - 2026-12-11

### Added

- Notice in the bottom right corner after a deploy: a new version is available, with Refresh and What changed buttons. Open pages check `GET /api/version` when the tab comes back to the front and every 10 minutes.

## [0.8.0] - 2026-12-11

### Added

- Version number after the logo, linked to this changelog.
- GitHub link in the header, before the theme switcher.

### Changed

- Full-width header fixed at the top, with the sidebar below it: the logo and the sidebar toggle always stay in the same place.
- On a phone, the page title moves from the header to the top of the page.

## [0.7.0] - 2026-12-10

### Added

- Developer mode toggle in the top right corner, shown only to owner IPs. `GET /api/me` returns `{ ownerIp, dev }`.
- Most first lists of the Plugins and Themes queues read all pages up to 5, so counts and string totals are exact for those lists.
- Overview shows string totals (waiting, fuzzy, untranslated) for core, plugins and themes.
- Overview Top 500 cards show the 7-day change, in a small box in the top right corner.

### Changed

- Developer mode is a plain on/off header (`x-gte-dashboard-dev: 1`) that works only from owner IPs.
- Overview card footers line up at the bottom of each row.

### Removed

- `OWNER_DEV_KEY` setting.

### Fixed

- A list saved before the page chain no longer shows "at least 0".

## [0.6.0] - 2026-12-09

### Added

- Refresh state on the tables: panels dim while they load, the core table shows progress, queued rows are lighter.
- Top 500: "Next to work on" list when nothing is close to 90 % or waiting.
- Panel titles link to their source pages on translate.wordpress.org and the Polyglots site.
- Recent locales: a chip for each visited locale (up to 5, this browser).
- `OWNER_IPS`: no row limits, core lock or minimum ages for the listed client IPs.
- Projects: Ipsum, the WordPress 7.2 default theme.

### Fixed

- Locale pages bypass the page cache of translate.wordpress.org, so a panel refresh no longer saves an old copy.
- Most first and Oldest first stay usable while the shown list loads.

## [0.5.0] - 2026-12-08

### Added

- Requests: Mark as done (per locale, this browser), Waiting and Done lists, and new replies since done.
- Row checkboxes on every list, with shift-click ranges.
- Open selected: opens the selected rows, 25 for each press.
- Copy names: the project paths of the selected rows, one on each line.
- Bulk Mark as done and Mark as waiting on Requests.

### Changed

- Core lock is 4 hours (was 6 hours).

### Fixed

- Checked and mixed checkbox states are visible in dark mode.

## [0.4.0] - 2026-12-04

### Added

- Plugins, Themes and Top 500 views refresh their old panels automatically (15 minute minimum age).
- Requests view refreshes its feed automatically.
- Queue counts up to 100+ from the page count of the Plugins and Themes queues.
- Slack notice when the automatic stop trips (`SLACK_BOT_TOKEN`, `SLACK_CHANNEL`).

### Changed

- Rate limits: core lock, row refresh limits for each IP, a global ceiling, and an automatic stop after 3 blocks in 24 hours.
- Request counts come from the locale page: 1 request for each plugin instead of 4.

## [0.3.0] - 2026-12-02

### Added

- Light, dark and system theme switcher.
- Personal project list for each locale ("Edit my list").
- Refresh locale data button.
- Night run at 23:18 UTC.
- The last locale opens when the URL has none.
- Share preview image and Open Graph tags.
- Read-only mode (`READ_ONLY=1`): serves the saved data and sends no requests.
- MIT license and contributing guide.

### Changed

- Default and minimum request gap is 10 s.
- Stepped pause after a block: 15, 30, 60, then 120 minutes within 24 hours.
- All links open in a new tab.
- The logo goes to the start page.

### Fixed

- The mobile sidebar closes after a navigation.

## [0.2.0] - 2026-12-02

### Added

- Locale panels: open requests, waiting queues and Top 500.
- shadcn/ui page with a sidebar.
- Refresh progress and an estimate of the time left.
- A restart keeps upstream pauses, the request gap, the budget and the run.
- polyglots in the editor tools list.

### Changed

- Core data refreshes only with the buttons (`AUTO_REFRESH` keeps the old behaviour).
- Old release branches refresh on page open only after 24 hours.

## [0.1.0] - 2026-12-02

### Added

- First release: translation status of WordPress core projects for each locale.
- Polite serial HTTP client with a request gap, Retry-After support and a global pause.
- Project store with atomic JSON persistence.
- HTTP server, dashboard page and locale list.

[Unreleased]: https://github.com/emreerkan/gte-dashboard/compare/v0.14.0...HEAD
[0.14.0]: https://github.com/emreerkan/gte-dashboard/compare/v0.13.0...v0.14.0
[0.13.0]: https://github.com/emreerkan/gte-dashboard/compare/v0.12.1...v0.13.0
[0.12.1]: https://github.com/emreerkan/gte-dashboard/compare/v0.12.0...v0.12.1
[0.12.0]: https://github.com/emreerkan/gte-dashboard/compare/v0.11.1...v0.12.0
[0.11.1]: https://github.com/emreerkan/gte-dashboard/compare/v0.11.0...v0.11.1
[0.11.0]: https://github.com/emreerkan/gte-dashboard/compare/v0.10.0...v0.11.0
[0.10.0]: https://github.com/emreerkan/gte-dashboard/compare/v0.9.0...v0.10.0
[0.9.0]: https://github.com/emreerkan/gte-dashboard/compare/v0.8.0...v0.9.0
[0.8.0]: https://github.com/emreerkan/gte-dashboard/compare/v0.7.0...v0.8.0
[0.7.0]: https://github.com/emreerkan/gte-dashboard/compare/v0.6.0...v0.7.0
[0.6.0]: https://github.com/emreerkan/gte-dashboard/compare/v0.5.0...v0.6.0
[0.5.0]: https://github.com/emreerkan/gte-dashboard/compare/v0.4.0...v0.5.0
[0.4.0]: https://github.com/emreerkan/gte-dashboard/compare/v0.3.0...v0.4.0
[0.3.0]: https://github.com/emreerkan/gte-dashboard/compare/v0.2.0...v0.3.0
[0.2.0]: https://github.com/emreerkan/gte-dashboard/compare/v0.1.0...v0.2.0
[0.1.0]: https://github.com/emreerkan/gte-dashboard/releases/tag/v0.1.0
