# WebKit compatibility checks

## Scheduled and manual checks

The [WebKit compatibility workflow](../.github/workflows/webkit.yml) runs all
seven suites on Tuesdays at 15:33 UTC on the default branch. To check a release
candidate, open **Actions → WebKit compatibility → Run workflow** and select
the branch. The workflow must first be on the default branch. It does not run
on pushes or pull requests and is separate from the required checks.

Each run builds the client on Ubuntu with Node 22 and uses the WebKit revision
from the locked Playwright dependency. It has read-only repository access,
uses no production credentials and uploads no artifacts. Like the other browser
checks, it skips private repositories.

Check the run summary for each suite's result and elapsed seconds. An individual
suite failure leaves the run red even if later suites pass. If the summary is
missing or incomplete, inspect the job log for setup failures, cancellation or
the 60-minute job timeout. Each suite has its own 15-minute limit.

## Local reproduction

Run from the repository root with Node 22 and the project dependencies installed.

```sh
npx playwright install webkit
npm run build
npm run test:webkit
```

Use `npm run test:webkit -- mobile desktop` for a focused rerun. Suites run
sequentially because they share loopback ports and disposable output under
`.runner`. The command prints the browser engine and version, continues after
individual failures, and returns a failing status if any suite fails.

| Suite | Evidence |
| --- | --- |
| startup | Production build, guest mode, bundle budgets, lazy loading and failed map import recovery |
| offline | Real service worker, offline deep links, reconnect, worker replacement and version prompts using simulated releases |
| mobile | Narrow layouts, tap controls, map pointer drag, playback, league stages and accessibility scans |
| desktop | Scouting, account layout, keyboard interaction, notification navigation and interrupted league actions |
| onboarding | Synthetic sign-in, invitation recovery, drafting and language changes |
| arabic | Right-to-left settings and invitation flows |
| languages | Spanish, German, French and Arabic league, scouting and notification screens |

Only the first two suites use the built client. The others use isolated UI
fixtures with mocked accounts and API responses. Rebuild after client changes.
Playwright WebKit cannot establish real Safari sign-in, Home Screen installation,
OS storage eviction or native two-finger pinch behavior. Check those separately
on Apple hardware. The local command does not change the required CI matrix.
