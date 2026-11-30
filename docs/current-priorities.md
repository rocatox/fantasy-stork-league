# Current app priorities

Reviewed November 29, 2026 (Eastern). This is implementation and planning guidance;
production measurements and verification receipts stay outside the repository.

## Current implementation

The reviewed history and roster changes are merged and deployed. They include
strict source-identity checks with bounded metadata refresh, oldest-first history
processing, bounded continuation of pending histories, separate history-freshness
monitoring, roster JSON-fragment serialization and refreshed display names.
Existing bird IDs, picks, archives and original-name searches remain intact.

Required build, isolated-regression, Chromium and Firefox checks passed for the
release. These include synthetic mobile, new-player and translated flows; they
do not establish physical-device acceptance or sustained production reliability.
Backups, account deletion, notifications, archive sharding and five-language
support are implemented. Their remaining work is verification, not initial setup.

## Before broader release

1. Verify the next scheduled history cycle on the deployed runner: cursor advancement,
   remaining work and bounded continuation where needed. Review a longer CPU/error
   window and request-specific samples. An already-current queue does not test catch-up.
2. Keep current guidance aligned with implementation. Treat dated audits as evidence
   for their stated scope, not as current setup instructions or readiness guarantees.
3. Refresh private backup/retention evidence and independently restore a recent backup
   in isolation. Review database headroom and notification/email budgets before
   choosing a wider pilot size; off-season idleness does not establish race capacity.
4. Run a small invitation pilot with unfamiliar users and an isolated private league:
   real sign-in, links/codes, usernames, scouting, drafting, reloads and notifications.
   Keep test email preferences off. See [the pilot checklist](new-player-walkthrough.md).
5. Complete physical iPhone/Android, installed-PWA offline/update, real-account and
   assistive-technology checks. Test a real Zen trackpad with dense histories and
   delayed responses; preserve the keyboard/focus rollback.
6. Obtain native-speaker review, especially Arabic mixed-direction names, scoring,
   deadlines and privacy wording. Review the intended public operational-data boundary.
7. Prioritize reproduced pilot/performance problems, then decide broader release
   readiness. Measure mobile startup and dense-trail behavior before speculative rewrites.

The next draft cutoff is January 16, 2027 at 00:00 America/New_York. This is a planning
constraint, not a promise that every release gate has passed.

## Constraints and deferred work

Keep free plans, private backups, notification preferences, scoring behavior and
stable source identities intact. Use isolated data and mocked emails for tests.
Use feature branches and required CI; merging and deployment are separate release
actions, not consequences of editing this plan. See the [operational checklist](operational-readiness-2026-11-29.md).

Push notifications, native apps, richer offline league editing and an interactive
onboarding tutorial remain deferred until user evidence justifies them. Supplemental
source content still requires appropriate authorization. Further repository-history
cleanup and external Support contact are separate from this app-development plan.
