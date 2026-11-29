# Operational readiness review — November 29, 2026

Reviewed approximately 11:20–11:35 a.m. Eastern. This supersedes the November 8
status in `current-priorities.md`. Production observations were read-only; no
imports, account changes, restore operations, deployments, or test emails were
triggered. Raw metadata, archive summaries, and diagnostic responses remain in
ignored local files; no backups, secrets, GPS tracks, or player data are committed.

## Release decision

**Do not describe the app as ready for an unrestricted release yet.** Current
storage, backup, email and source-import checks are healthy. Remaining gates are
resource-limit attribution/remediation and reliable incremental-history catch-up.
A green sync workflow is not proof every history was checked in the current slot.

## Friedel: cause and outcome

The four runs below failed on the same history identity guard:

- [46200390145](https://github.com/rocatox/fantasy-stork-league/actions/runs/46200390145)
- [46203986239](https://github.com/rocatox/fantasy-stork-league/actions/runs/46203986239)
- [46206400343](https://github.com/rocatox/fantasy-stork-league/actions/runs/46206400343)
- [46214015499](https://github.com/rocatox/fantasy-stork-league/actions/runs/46214015499)

A private prior snapshot identifies Friedel as Movebank individual `9016695468`
in study `8702046608`, with cached label `Friedel  12369 AJC53`. A fresh authorized
read of Movebank metadata returned that same ID and ring, renamed to
`Friedel +  12369 AJC53`, with mortality date **November 21, 2026**. A bounded
incremental event read returned one event carrying the new label. The old
runner compared it to the stale cached label and failed before writing any
months. It did not silently accept a different individual or advance completion.

The November 29 discovery produced an existing in-app memorial event at about
12:17 a.m. Eastern; its stored payload has `emailSuppressed: true`. The current
roster, history state and both archive stores no longer contain Friedel. This
matches the existing off-season deceased-bird cleanup policy. **His history did
not catch up; it was removed by lifecycle cleanup.** The audit did not resurrect
him, recreate his history, or change that policy. Previous archive data is not
available live for a fresh record-by-record comparison after cleanup.

The proposed runner fix performs one bounded metadata refresh after a label
mismatch, resolves only the same stable individual ID, discards the partially
read stream, and repeats strict label validation. Unchanged, missing, ambiguous,
or still-mismatched identities fail closed. The same path covers sampled-month
reconciliation. Metadata refresh is cached once per study per run. This fix is
**proposed, not merged/deployed**; it changes neither scoring nor notifications.

## History catch-up and correctness

Read-only D1 snapshot: **201 stored birds, 201 complete initial archive states,
5,121 archive month summaries**. Across all stored birds:

- Stable IDs match cached source metadata.
- The archive includes each bird's latest valid fix stored in the app.
- Migration/boundary versions are current.
- Recomputing season summaries matches all published ranking summaries.
- No incomplete initial imports or summary consistency errors were found.

The public roster shows **200** birds: Lui's last fix aged past 30 days and his
stored row is awaiting normal cleanup. This is not a missing history import.

Incremental freshness is **partial**: 149 history states are in the November 29
06:00 Eastern slot and 52 remain in the preceding 00:00 slot. The latest successful
[run 46256015000](https://github.com/rocatox/fantasy-stork-league/actions/runs/46256015000)
checked 149 histories and logged `remaining-history-queued` at its 22-minute
budget. Earlier [run 46228061022](https://github.com/rocatox/fantasy-stork-league/actions/runs/46228061022)
checked 154; [run 46252034855](https://github.com/rocatox/fantasy-stork-league/actions/runs/46252034855)
then checked the remaining 47. All three published 201 statistics summaries.

Thus stored observations are covered, but later source corrections for the 52
older cursors have not been independently verified. Next work should ensure
bounded continuation and fair oldest-first processing, and monitor history-cursor
lag separately from study-import freshness. Do not extend run times or force
reconciliation blindly; retain provider retry bounds and free-plan limits.

## Current operations

| Area | Evidence | Assessment |
| --- | --- | --- |
| Study imports | All 17 source states current; no overdue studies | Healthy |
| In-app/email work | Zero notification queue; zero pending player/report emails; zero failed/uncertain deliveries in latest monitor sample | Healthy |
| Email allowance | Latest sync sample: 2/270 daily and 22/8,100 rolling app-budget usage | Headroom now; not a race-season volume guarantee |
| Account deletion | Reconciliation checked; no pending cleanup | Healthy |
| Main D1 | 3,276,800 bytes | Below internal warning thresholds |
| Archive 1 | 129,761,280 bytes | Below internal warning thresholds |
| Archive 2 | 129,810,432 bytes | Below internal warning thresholds |
| Backup | Latest successful capture restored all 3 databases locally, encrypted/uploaded, downloaded/verified, pruned 1 old copy | Healthy; no new independent recovery drill in this review |

[Backup run 46172326510](https://github.com/rocatox/fantasy-stork-league/actions/runs/46172326510)
completed November 28 at 1:03 p.m. Eastern: 232,824,443 encrypted bytes,
`downloadVerified=true`, `localRestoreVerified=true`, `removedOldBackups=1`.
The preceding two listed backup runs also succeeded. Backups remain private.

## Reliability and free-plan headroom

The previously pending full-day window is now complete: **November 27 at
7:32:12 p.m. through November 28 at 7:32:12 p.m. Eastern**. Cloudflare reports
55,875 successes, 41 client disconnects, and **35 exceededResources outcomes**.
Success CPU quantiles are approximately 2.79 / 19.62 / 35.06 ms (p50/p95/p99).
Thirty-three resource failures cluster on November 28 at 4:02–4:11 p.m. Eastern;
one occurred at 4:28 p.m. and one at 6:22 p.m.

The retained signed-in sample from the start of that window has four successful
league requests (7–26 ms CPU) and two successful notification requests (4 and
21 ms). It is a small sample, not full-day signed-in percentile coverage.
Detailed retrospective telemetry access returned HTTP 403. Endpoint and version
attribution remain unverified; do not label these failures fixed or assume they
were caused by the later UI changes. Analytics can be sampled/lagging and span
multiple deployments. Current `/api/health` success does not negate these failures.

For the complete **November 28 UTC quota day**, reported app Worker outcomes total
57,389 (57,314 successes, 40 client disconnects, 35 resource failures). Across the
three databases: **2,607,525 rows read and 43,560 rows written**. These are measured
app/database figures, not an account-wide billing reconciliation or a safe
player-count forecast. Source imports and background work contribute to them.

Published free-plan references checked November 29:
[Workers](https://developers.cloudflare.com/workers/platform/pricing/) lists
100,000 requests/day and 10 ms CPU per invocation;
[D1](https://developers.cloudflare.com/d1/platform/pricing/) lists 5 million rows
read/day, 100,000 written/day and 5 GB total storage. Account-wide limits are
shared. More archive storage does not increase daily read/write or CPU allowances.

## Validation and next actions

The proposed identity-refresh fix passed six focused identity tests, existing
identity/retry tests, the full 217-test unit suite and SQLite/integration chain
with external networking blocked, runner bundling, and the production build.
Wrong identities, ambiguous IDs, persistent mismatch, partial streams, transient
retry, and access-denied behavior are covered. All email tests were mocked.

1. Review/merge the label-refresh fix; verify its next normal scheduled use.
2. Attribute the 35 resource failures with an authorized diagnostic route or a
   bounded fresh trace; fix the affected work before claiming broad readiness.
3. Drain and monitor incremental-history lag without starving older cursors.
4. Run a small real-user pilot, physical-device checks, and native-speaker review.

No plan upgrades, additional paid services, production writes, or test emails
were introduced by this audit. Keyboard/focus rollback remains intact.
