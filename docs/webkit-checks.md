# WebKit compatibility checks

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
