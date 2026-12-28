# Operations reference

Reviewed against repository implementation on November 7, 2026. This is an operating reference, not a fresh production health check. Keep secrets, private database exports, report details and GPS diagnostics out of Git, chat and public workflow artifacts.

## Runtime and configuration

### Approved source update — November 27, 2026

The registry contains 17 studies. Nine collaborator studies are explicitly approved for use and public display: 8740141174, 8739749420, 8702046608, 8739832651, 3883692006, 1176017658, 8732924035, 927364554, and 2204484313. Each has a linked source attribution; CUSTOM permissions are scoped to approved IDs and do not imply a Creative Commons license. Changed source terms still require review. Dense studies use individual GPS partitions. First imports remain silent bulk additions; subsequent discovery follows notification preferences. Eligible and research birds enter the existing resumable history queue.

Old Loburg study 10449318 is retired; it is distinct from the newly approved Loburg 2022–25 study 2204484313. Retired birds cannot reappear in scouting, eligibility, history reads or imports. Cleanup removes their source state and archived tracks while preserving drafted picks and historical league results. Existing picks are marked unavailable for the normal replacement flow before their roster rows are removed. The new study does not silently substitute a different bird into an existing pick.

| Component | Responsibility | Configuration |
| --- | --- | --- |
| Cloudflare Worker | App assets/API, authentication, D1 writes, sync dispatcher, notification/email pumps | `wrangler.jsonc`, `worker/index.ts` |
| Main D1 `DB` | Leagues, birds, lists, account preferences, race evidence, notifications and reports | `drizzle/` migrations |
| History D1 `HISTORY_ARCHIVE` | Migration archive storage | `drizzle-history/` migrations; history storage also uses the main database |
| GitHub Actions | Movebank imports, race reconciliation, history and migration-statistics processing | `.github/workflows/sync.yml` |
| Clerk | Google/email sign-in, usernames and verified email lookup | Production instance and Worker keys |
| Brevo | Opt-in player email and owner bug-report email | API key and verified sending subdomain |

Worker secrets: `CLERK_PUBLISHABLE_KEY`, `CLERK_SECRET_KEY`, `SYNC_SECRET`, `GITHUB_SYNC_TOKEN`; email uses `BREVO_API_KEY`, `EMAIL_FROM`, `EMAIL_ENABLED`, and bug-report delivery uses `BUG_REPORT_EMAIL`. The GitHub repository holds `MOVEBANK_API_TOKEN` and the matching `SYNC_SECRET`. Never expose secret values in output or command arguments. The sync timer token needs access to the named repository's Actions workflow dispatch/run APIs; it does not belong in the frontend.

`APP_ORIGIN` and `LEGACY_APP_ORIGIN` are configuration values, not credentials. The existing deployment and legacy redirect should remain intact during maintenance.

## Scheduler controls and interpretation

- An email-only Cloudflare cron runs every minute, processing at most six due messages and reporting status/jobs in health.emailTimer. It does not dispatch Movebank syncs or league maintenance.
- Cloudflare sync/in-app maintenance checks at minutes 11, 26, 41 and 56 each hour. `SYNC_ENABLED=true` enables its GitHub dispatcher; `GITHUB_SYNC_TOKEN` must be configured.
- GitHub's fallback checks at minutes 17 and 47. `SYNC_SCHEDULE_ENABLED=true` enables only the `schedule` event path. Manual and Cloudflare-triggered `workflow_dispatch` runs bypass that variable.
- Setting `SYNC_ENABLED=false` alone does not pause GitHub fallback imports, manual runs, or the separate notification/email pumps. Do not remove the shared cron just to pause imports: that also interrupts scheduled in-app maintenance. Email retries use their separate minute cron.
- `EMAIL_ENABLED=false` pauses sending without changing saved opt-ins. Player email can expire while paused; see the email guide. It does not stop in-app event capture.
- The dispatcher checks active runs, uses a lease and 30-minute cooldown, and allows at most three attempts per slot. A successful GitHub dispatch response only means accepted, not imported.
- Location imports and race reconciliation run every two hours during racing (January 16 through June 30) and every six hours otherwise. Slots start on even Eastern hours in season. Discovery is daily within approved studies. Slot checks may skip sources already imported by another trigger.
- Normal runs ask the authenticated sync endpoint for approved study IDs with pending discovery checkpoints. They alternate unfinished and other studies, starting with an unfinished study and preserving rotation within each group. If the lookup fails, the ordinary rotation still runs. Whole-study retries remain behind first attempts.
- During racing, the first eligible study pass with both daily discovery and live verification due stops study work at workflow minute 33. This targets 15 minutes of race verification before minute 49, allowing a minute for handoff. The study summary reports `raceReserved`. A single replaceable `race-study-reserve` row in `sync_state` limits the initial reserve to once per Eastern slot. It needs no migration. A previous claim, current study success, valid pending checkpoint, later timer attempt, forced reconciliation or unavailable hint prevents this initial reserve. No extra dispatch is requested.
- A second timer dispatch in that slot can shorten its 42-minute study allowance only after successfully resuming and committing the sole pending checkpoint. This requires an initial reserve, current live progress, deferred live checks and no failed live gaps. Manual runs, GitHub reruns and third attempts keep the ordinary continuation budget. Look for `continuationReserved` alongside `raceReserved` in the study summary. Allow at least 30 minutes of study budget and target 15 minutes for verification before the earlier of workflow minute 49 and the next Eastern slot. Skip the change if less than 10 minutes would remain after allowing a minute for handoff. This limits study time surrendered to 12 minutes. Actual discovery completion can slip further while waiting for another dispatch.
- A protected pass can spend up to five seconds on a final checkpoint request after a download times out, then up to 15 seconds releasing its lease. An interrupted partition must be fetched again. A budget deferral leaves the committed snapshot in place and does not clear a separate source failure. Check `unresolvedFailures`, `retriesPending` and `unstarted` in the study summary. See the [reserve rehearsal](race-resilience.md#race-verification-reserve).
- Individual discovery checkpoints expire at the next Eastern sync boundary or after the original interval (six hours outside racing, two during racing), whichever comes first. Retries keep the original start time. Each resume rechecks access, metadata and prior import state. Forced reconciliation bypasses saved progress. Check the runner logs for `discovery-resumed` and confirm a successful commit before treating a source as current.

### Previous-season race checks

The race runner checks active seasons first, then unresolved seasons, then finalized seasons. The default order is unattempted birds first, then the least recently attempted. A live failure counts as an attempt for ordering only. A budget deferral keeps the previous attempt time. When live failures remain, the runner starts with a full verification from the study whose most recent outstanding failure is oldest. Success restores the default order. Otherwise healthy studies go ahead of further probes, and a single failed tracker leaves its siblings eligible. Only a successful check refreshes the evidence. Each bird gets at most one download per season per pass, using the fastest schedule required by its leagues.

The shared allowance for slow failures is half the remaining race time at queue planning, capped at nine minutes. Failed study metadata or GPS reads taking at least one minute count toward it. After that threshold, the runner defers outstanding failed birds and unverified live studies with multiple failed birds. The threshold governs new work, so an in-flight request can exceed it. First-time failures can still use the whole pass. Skipped targets stay pending. Deferred checks never clear existing failures. The next scheduled pass rotates probes using existing race gap timestamps.

Final standings require a successful full-season export for every pick, started at or after the later of 72 hours past season end and 72 hours past the league’s latest result change. A roster import cannot substitute for a race export. During an outage, confirmed arrivals retain their points in the provisional standings. Birds without arrivals show “Awaiting data” when checks are missing or overdue. Check the race queue for unresolved birds before investigating missing final notifications. Once verified, results stay final through later maintenance outages unless a correction reopens review.

- After the July 1 Eastern midnight finish, unresolved results use the six-hour maintenance windows even during a later live season.
- After verification, finalized results get one check per Eastern calendar day through July 31 and one per Eastern calendar month starting August 1. A scoring correction reopens review. A late change in an older season may take until the next monthly check to surface.
- Only committed exports count. The export start determines the period so a check spanning midnight does not consume the next period. Missed birds stay due on the next run. Rule, migration detector or boundary version mismatches bypass the longer intervals.
- Manual `reconcile` requests include all eligible seasons and bypass the usual same-slot skip. Workflow budgets still apply. Scheduled queue totals omit previous-season checks that are already current.

### Historical maintenance

History and migration statistics share six-hour Eastern windows beginning at midnight, 6 a.m., noon and 6 p.m. year-round. Slots follow local wall time through daylight saving changes. A live-only run checks the window status and skips completed archive and statistics work before loading the roster or retention data. The statistics runner records completion in the existing sync_state table only after the server verifies both queues. An incomplete window, a late new history or a blocked ranking can still resume between regular passes.

History logs report `monthsWritten` and `monthsUnchanged` per completed bird and across the queue. Unchanged months still require a read and retention check. The runner skips compression, upload, verification and statistics invalidation only when every retained field and the history summary match a binary archive at its destination with no legacy copy pending. A changed month invalidates dependent statistics before publication, so interrupted writes may cause extra recomputation. Queue counts include finished month operations even if the bird later needs another pass.

For each successful statistics attempt, `statistics-complete` reports archive months fetched (`monthsRead`), summaries reused after GPS screening (`reusedMonths`), summaries recalculated (`analyzedMonths`) and summary updates acknowledged (`monthsWritten`). The old full-year workload corresponds to `analyzedMonths + reusedMonths`. Reads include adjacent-year context. Counts exclude earlier failed attempts and do not measure D1 row billing.

The runner screens a full year with the previous December and following January, sharing those reads between consecutive years. It recomputes missing or outdated summaries and checks uncertain cases such as outliers or arrivals that rely on neighbouring months. It writes only changed results, repairing dependent summaries before completing stale months so a retry can resume safely.

The workflow's manual reconciliation and statistics-only options bypass the completion check. The timer checks, cooldown, dispatch limit per live slot and workflow time budgets are unchanged. The cadence does not change the resolution of stored observations, map playback or player notification delivery.

### Sync time limits and continuation

The first workflow step starts a shared clock before checkout and installation. Studies stop by minute 42, race reconciliation by 49, history by 53 and statistics by 56, subject to shorter per-stage limits. Runners stop taking new items with 30 seconds left in their window. The last four minutes of the 60-minute job are reserved for cleanup and capacity reporting. Setup delays and slow cleanup can reduce this margin.

Check each `*-queue-summary` for `reason`, `remaining` and `workflowSeconds`. A successful job can leave work pending. A budget warning means the time window closed. A deferral warning means a lease was busy. Check the next run for progress on the oldest history cursors, unfinished races and stale rankings. If the dispatcher reaches `retry-limit`, automatic dispatch waits for the next slot. Investigate repeated stalls on the same item before forcing a full run.

Routine statistics passes skip current rankings. Missing or outdated summaries, rule or boundary changes, expired rankings and deferred leases trigger another check. Manual statistics-only and reconciliation runs request the full queue and still obey the time limits.

### Deferred migration statistics

When another process holds a bird’s history lease, the statistics runner logs `statistics-lock-deferred` and continues with the next bird. The next statistics pass retries automatically. A conflict at least 20 minutes after the first deferral fails the workflow with `STATISTICS_LOCK_PERSISTENT`, even if the lease changed owners. Other unexpected claim or write failures still fail the workflow.

The operational monitor warns after 90 minutes without a successful statistics publication for a deferred bird. Email follows two consecutive abnormal checks. Look for the bird ID in the sync logs and confirm a later `statistics-complete` with `rankingPublished: true`. Leave active leases in place.

## Read-only health checks

For expired messages and failed operational alerts, see the [private email monitoring guide](email-delivery-monitoring.md).

1. `/api/health`: inspect `ok`, configuration booleans, `timer.lastCheckedAt`, `timer.status`, `timer.lastAcceptedAt`, notification processor status/queue depth and email processor state. These show different stages; none alone proves all imports succeeded.
2. `/api/birds`: inspect each of the eight source states and `overdueStudies`. Observation age is independent of the last successful download. A source can sync successfully without a new bird observation.
3. GitHub `sync.yml`: inspect the actual run title, status and step logs. A Cloudflare run is titled `Sync approved studies (Cloudflare timer)` and has event `workflow_dispatch`; GitHub fallback uses `schedule`. Do not label a manual run as automatic.
4. Distinguish source imports from policy skips, then check the race, history and statistics stages independently. An up-to-date incremental history check with zero new events is different from skipped or failed work.

Transient failures retain prior data and may retry. Persistent `token-required`, token-format or GitHub HTTP errors require configuration/access investigation. `retry-limit` stops additional dispatcher attempts in that slot; inspect the failed run before forcing work. A blocked queue or repeated email error requires separate attention even when bird imports are healthy.

## Development, deployment and verification

Use the Node version required by `package.json`. Routine checks are `npm test` and `npm run build`. `npm run deploy` publishes the built Worker/assets; it does not apply database migrations. `npm run db:migrate` applies main DB migrations remotely. For a new environment or schema change, also apply pending archive migrations with `wrangler d1 migrations apply HISTORY_ARCHIVE --remote`, using the configured database bindings. Review and back up relevant state before schema changes.

The sync workflow has manual `reconcile` and `statistics_only` inputs. They perform real writes against its configured origin. A forced reconciliation is not a read-only test or a normal requirement after a documentation/UI deployment. Do not manually replay accepted email batches.

`npm test` runs synthetic unit and SQLite integration tests, including `tests/full-season-rehearsal.mjs`. The rehearsal stubs authentication and external HTTP, uses no production credentials, and writes its synthetic report under ignored `.runner/`. It does not verify live scheduler execution, real mail delivery, browser rendering or provider availability; those need explicitly scoped checks.

## Data recovery and capacity

The original Sites retirement snapshot and October 27 history recovery copies are historical local recovery artifacts. They are not a current scheduled backup of today's users, leagues, lists or notification state. Keep copies private and distinguish original-app recovery from current Cloudflare recovery.

The November 7 [backup/restore drills](backup-recovery.md) verified both stores locally and in isolated hosted Cloudflare D1 databases: exact schema/row matches, 2,527 history chunks, 9,928,635 locally decoded observations and all 36 saved rankings. Application checks read all 36 profiles and standings for four leagues against the hosted copies, with email disabled and no sending keys. All temporary databases were deleted; production remained healthy and unchanged. Before a destructive change, capture a fresh recovery point and matching source revision. The subsequent isolated Worker rehearsal verified existing Clerk session authentication, restored league/roster access and reload persistence, then removed the test Worker, domain and databases. These drills do not establish automatic/off-device backups, a fresh identity-provider login challenge or production traffic cutover. Do not upload raw GPS or private account/league data to public GitHub artifacts. See the [capacity audit](capacity-audit.md) for ongoing limits.

The app uses bounded Worker work, GitHub imports and D1 storage rather than R2. Email enforces its own shared send budget; provider quotas and account-wide usage still need monitoring. No claim of unlimited free capacity or automated backup coverage is implied. See [email notifications](email-notifications.md) and [bug reports](bug-reports.md) for retention and delivery limits.


November 7 race-notification release: main migrations 0014 and 0015 are applied in production; do not treat them as pending. Worker version 5f5e29bf-bc6b-49d6-a168-a96b9e8ca9dc passed live source/history/statistics verification and the next scheduled background tick. Scoring edge cases remain validated by the isolated season suite; no live race targets existed during release. Details: [capacity rehearsal production release](race-capacity-rehearsal.md).


Pending cycle-notification release: migration 0016 must precede the updated Worker, and the updated race runner must be published only after the Worker supports cycle-begin/cycle-end. The runner closes cycles in finally; abandoned cycles expire after 25 minutes and the next notification callback closes them transactionally. See the isolated cycle results in race-capacity-rehearsal.md. This feature is tested locally, not yet deployed.


Cycle release completed November 7: migration 0016, Worker ddd2e52a-0ba6-47d5-ba2a-e329d2dc3528 and runner d271d35 are live. Verification run 42415311685 imported all eight studies and updated all 36 histories/statistics; rankings/leagues and email counters stayed unchanged. Automatic notification/email timers passed; no live race targets existed. Earlier pending-release notes are superseded. See race-capacity-rehearsal.md for the full release record.
