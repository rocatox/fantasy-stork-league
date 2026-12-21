# Operational monitoring

The production Worker checks operations every 15 minutes alongside the existing
sync timer. Monitoring uses a separate authenticated self-request so it does not
add work to player requests or share the sync handler's CPU budget. No new paid
service, database, cron schedule, or GitHub workflow is required.

## Checks

| Check | Threshold |
| --- | --- |
| Backups | No verified backup workflow completion in 30 hours |
| Study imports | Any of the 17 approved studies lacks a success within its normal interval plus 90 minutes: 3.5 hours racing, 7.5 hours off-season |
| History | Any archived bird's cursor or queue time is older than 7.5 hours year-round (six hours plus 90 minutes) |
| Statistics | A lock deferral has persisted for at least 90 minutes |
| Storage | Each bound database: prepare at 350 MB, expand at 400 MB, critical at 450 MB; unavailable size is an unknown condition |
| Email | Warning at 100 pending messages or oldest at least one hour; critical at 500 messages, oldest at least 24 hours, or failed/uncertain deliveries created in the last 24 hours |

Backup checks use GitHub Actions read access through the existing sync token.
A successful workflow with a skipped capture job does **not** count. The named
capture/restore-check/encrypt/upload step must have succeeded in a successful
job. This is evidence of the workflow's verified upload, not a fresh independent
download or a guarantee that someone has not subsequently deleted a Drive file.
Manual verified backups also count as recovery points. Retention remains the
backup workflow's responsibility.

### Backup scheduling fallback

The daily 09:38 UTC schedule remains primary. At 25 hours since the most recent
verified capture step, the 15-minute monitor can use the existing sync token's
Actions write access to dispatch backup.yml on main with freshness_fallback=true.
This gives five hours of margin before the unchanged 30-hour alert threshold.
Missing verification evidence or unavailable GitHub metadata prevents dispatch.
The monitor defers to pending or active sync and backup runs, the sync timer
lease and recent sync dispatches. Both workflows share a serialized queue
that preserves pending work.

The backup-fallback row in sync_state reserves each attempt before the POST,
including ambiguous timeouts. Attempts are at least two hours apart and
limited to two per rolling 24 hours. Inspect operational-monitor in sync_state
under sample.backupFallback for the last decision. A dispatched status only
means GitHub accepted the request. Check the capture step for recovery.

After entering the shared queue, fallback runs recheck the 25-hour threshold.
Daily runs skip a duplicate capture within six hours of a verified backup.
If the recheck cannot verify freshness, the daily run proceeds and the fallback
skips. Ordinary manual captures and authorization-only checks remain available.

Set BACKUP_FALLBACK_ENABLED to false on the Worker to stop fallback requests
while retaining monitoring and daily backups. Disabling SYNC_ENABLED or
OPERATIONS_ENABLED also disables fallback requests. The repository variable
BACKUP_SCHEDULE_ENABLED must be true for either automatic capture to run.
To pause all automatic work without skipped workflow requests, disable both
backup flags. The fallback still depends on GitHub Actions, Drive and the
existing credentials. Persistent failures require operator investigation.

### Drive inventory (G3.4.4, observation only)

The separate backup-inventory.yml workflow runs daily at 20:23 UTC and
supports manual runs. Both require main and BACKUP_INVENTORY_ENABLED
set to true. It shares the backup concurrency group to avoid an upload or
prune during a scan. It has no D1 credentials, decryption key or backup
contents. OAuth token exchange is followed only by Drive metadata GETs.
The existing drive.file grant limits visibility to app-accessible files.
The script checks the folder marker, trash status, paginated permissions
and file listings, per-backup sharing, size, stored upload fingerprint and
Drive SHA-256 when supplied. It checks account-wide free bytes. An incomplete
listing is an access failure. No inventory check repairs or deletes files.

The authenticated /api/backup-inventory endpoint uses SYNC_SECRET. Its GET
returns a generation and expected count. POST accepts a receipt, a reviewed
initial seed or an audit against the same generation. The runner sends
timestamps, byte counts, checksum evidence and flags. Drive IDs, filenames,
permission identities and credentials stay out of reports. Only bounded
expected receipts and aggregate findings persist in the backup-inventory
sync_state row. Concurrent or stale observations are rejected. No migration
is needed. The operational monitor samples the result every 15 minutes.

For initial setup, deploy BACKUP_INVENTORY_MODE set to observe
on the Worker first. Before enabling receipt reporting, seed the empty
ledger once by authenticated POST with kind "seed" and receipts ordered
oldest first. Each receipt has at (canonical UTC ISO capture timestamp
including milliseconds), bytes (encrypted length), runId (numeric Actions
run ID) and optionally hash (lowercase SHA-256 for historical records).
Use verified upload receipts covering the retained weeks, up to 120 entries.
Exclude skips and authorization-only runs. Review dates and sizes against
the independent backup history. Never seed from a potentially damaged listing.
Historical receipts without hashes rely on the stored upload fingerprint
and Drive checksum for content comparison. Replaying each capture uses
the exact seven-date, four-week retention function shared with the uploader.

Then set the repository variable BACKUP_INVENTORY_ENABLED to true. The
backup job emits a receipt only after download verification and marking the
file verified. A separate best-effort step sends it even if pruning failed.
Reporting failure cannot reverse a verified upload. Review any report failure
and compare against Actions before accepting inventory coverage. The observer
checks for a missing latest receipt after a 30-minute settling period.
Manually run the inventory workflow and inspect the private operations
sample and findings. Observe mode queues no inventory emails. Verify at
least three scheduled runs with complete scans, matching recovery points,
no findings and successful receipt reporting before considering alerts.
Alert mode requires separate approval. To pause inventory, disable the
repository variable and deploy with the Worker mode unset. Reconcile
receipts missed during a pause before resuming.

In alert mode, confirmed checksum or size mismatches, missing latest copy,
sharing, invalid folder and insufficient upload space are critical on the next
monitor poll. The reserve is the latest encrypted size plus 200 MB. Warn below
2 GB free, on a size drop over 30%, missing older copies, extra or unverified
copies, missing checksums or unreadable inventory. These discrepancies trigger
a second independent scan after 30 seconds for confirmation. A missing receipt
is checked against successful workflow metadata. A complete check overdue
by 36 hours warns and 48 hours is critical, measured from the first monitor
observation if no complete check exists. The existing 30-hour backup freshness
alert remains separate. Delivery uses the owner outbox, daily reminders and
two healthy monitor polls following a clean result. Metadata checks cannot
replace an independent decryption and recovery drill.

### General notification policy

Other checks require two consecutive abnormal observations before notifying. Unchanged
incidents remind at most once per 24 hours; changed severity produces a new
notice after two samples. Two healthy observations produce a recovery notice.
Unknown telemetry never counts as healthy. Overlapping runs are leased, with a
10-minute minimum between samples; queued alerts and state commit atomically.

## Sync failures and recovery

The monitor reads the ten most recent main-branch sync runs on each check.
Its first successful observation establishes a baseline without replaying past
incidents. A monitoring outage longer than that window can hide older failures.
The monitor reads job steps for a new failure and accepts only known stage
names and fixed diagnostic labels. It does not download workflow logs.

### Reading study import failures

In the **Sync and discover approved storks** step, group JSON records by
`studyId` and `attempt`. Check the final `studies-queue-summary` even on
successful jobs. A budget stop can leave later studies waiting.

The runner checks each approved study once before starting any whole-study
retries. Each new GitHub workflow run shifts the start by six places across
the 17 studies. Three consecutive run numbers cover all 17 if each reaches
at least six positions. Re-running the same workflow number keeps its order.
Manual full reconciliation uses the same ordering and bypasses current-slot
skips. Source retries within a study still honor Movebank backoff.

The summary counts each study once. `completed` includes current-slot skips.
`firstStudy` identifies the rotation, `unstarted` counts untouched studies,
and `retriesStarted` and `retriesPending` describe the second pass.
`unresolvedFailures` includes failures awaiting a retry when time runs out.
Those still fail the job. A budget stop alone remains a normal deferral.

- `source-request-retrying` identifies the operation, failed `sourceAttempt`,
  next request attempt and delay. A source retry stays within the same study
  attempt. A new study attempt starts the download over.
- `study-progress` reports after a completed partition when at least a minute
  has passed since the last report. `partitionsCompleted` and `eventRows`
  count fully read partitions only. They describe in-memory work. Only a
  successful commit publishes the snapshot.
- `study-failed` includes a fixed reason, HTTP status or recognized network
  codes when available, elapsed time and remaining budgets. If `retryQueued`
  is true, `retryDelayMs` is the minimum delay. The runner releases the lease
  immediately and counts time spent on other studies toward that delay.
  A commit failure marked `unconfirmed` requires checking the stored snapshot.
- `study-deadline` means the 18-minute study download window closed before
  another partition could start. `stage-budget` identifies the shared
  42-minute limit. A request timeout alone does not establish either limit.
  `study-deferred` records a normal stop for continuation.

The first terminal study failure can supply a fixed alert label. A retry
that succeeds does not supply a failure label. Never paste source responses,
credentials, individual identifiers or request URLs into incident reports.

Repeated unsuccessful runs stay in one incident until a later successful run
and database checks confirm recovery. The monitor verifies all approved studies
for the affected live slot and tracked histories for the corresponding six-hour
maintenance window or later. It also requires no outstanding
statistics, locks or race work, no active run and healthy freshness checks.
A successful workflow alone can still leave work pending. The incident and
queued notices are written together using the existing operations tables.

An isolated failure does not send an extra warning. Even if it clears between
checks, a verified recovery sends one owner notice with the run links, elapsed
time between workflow completions and queue counts. Only scheduled and
Cloudflare timer follow-ups are described as automatic. Existing overdue
notifications still require two bad samples and two healthy samples to clear.
The timer status is advisory. Operations never dispatches or retries syncs.
GitHub's separate workflow notification preferences are unchanged.

## Owner alerts and free limits

Alerts go only to the existing `BUG_REPORT_EMAIL`, using the Brevo sender and
shared delivery lease, cooldown, idempotency keys and attempt budget (270/day,
8,100 over the existing rolling window). They are separate from player channel
preferences and do not change those preferences or batch player emails. One
monitoring message may contain several operational conditions found together.
Operational messages have priority over player mail, but deduplication limits
their volume. Pending alerts expire after two days, diagnostics after 30 days.
Ambiguous sends are not retried beyond the provider's safe idempotency window.

Email allowance exhaustion, provider outages, a stopped Worker timer, or a main
database outage can delay/prevent alerts. This is **not an independent uptime
monitor**. Keep GitHub's native workflow-failure notifications enabled as an
additional channel; they cannot detect a workflow that never starts. No monitor
can claim successful delivery until the provider accepts it, and acceptance is
not inbox receipt.

## Private diagnostics and controls

`OPERATIONS_ENABLED=true` enables sampling and alert delivery. Disabling it does
not disable syncing or player notifications. The owner address and Brevo key
remain hosted secrets. No credentials, locations, league names or account details
are included in operational alerts or public health output.

`GET /api/operations` requires `Authorization: Bearer <SYNC_SECRET>` and returns
the last private sample plus email status counts. `POST` with the same credential
requests a sample (still subject to the minimum interval); it can queue genuine
alerts. Do not put the secret in URLs, logs, GitHub artifacts or chat. Migration
0018 creates only the operational state/queue tables. Recovery drill configuration
disables operations and blocks this endpoint.

`node tests/operational-monitor.mjs` uses isolated SQLite and mocked GitHub/Brevo.
It covers thresholds, racing/off-season intervals, skipped backups, unavailable
telemetry, concurrency, repeat suppression, recovery, shared budgets and stable
retry payloads. The existing email suite verifies player settings and unsubscribe
behavior remain unchanged. Never inject a synthetic incident into production to
test delivery.

## Production verification � November 7, 2026 (Eastern)

Migration 0018 and Worker `229d670a-5a3c-4ee7-9753-7ba5776bb77d`
were deployed at source revision `6a25191`. The first naturally scheduled check
ran at 2026-11-08 04:11:35 UTC (11:11 p.m. Eastern): all six checks were healthy.
It verified backup run 42428420981's capture step completed at 00:12 UTC,
all eight study successes were current, and measured main 995,328 bytes,
archive 1 138,727,424 bytes, archive 2 40,960 bytes. Player/bug email pending
and recent terminal-failure counts were zero. No operational email was queued
or sent. This observes monitoring execution, not a new scheduled backup.

The full regression suite passed (179 unit tests plus integration suites,
including operational monitoring, email preferences and full-season scoring).
The production build passed. Unauthenticated monitoring access returned 401.
The frontend assets remained byte-for-byte the same build names as the keyboard
and focus rollback; no app UI files changed. Alert delivery/recovery and
simulated failures were tested only with mocked email, not live test messages.
