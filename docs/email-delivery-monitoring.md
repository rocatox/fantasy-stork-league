# Private email monitoring · G4.4.2

Use the authenticated **GET** request to `/api/operations`. Check `monitor.checkedAt` for freshness. The snapshot reflects the last monitor sample and can lag the live queue. The top-level `email` array remains a separate count of retained operational rows by status.

## Reading monitor.sample.email

- `pending` and `oldest` cover player and bug-report mail. `pastExpiry` counts pending player events older than 48 hours awaiting cleanup, including during quota holds. Once marked expired they leave the pending count.
- `failed` counts terminal player and bug-report failures recorded in the preceding 24 hours. The `expired` and `uncertain` counts are subsets. An uncertain delivery may already have reached the provider. Avoid replaying it automatically.
- `player`, `bug` and `operational` each show recent counts, `reasons` by terminal status and `lastFailureAt` in Unix milliseconds. Operational mail has separate pending and oldest fields. Counts refer to messages, so multiple alerts grouped in one operational email count once.
- A missing sample or `error: true` means visibility is unavailable. Check the monitor, migration and database before concluding that the queue is healthy.

## Responding to problems

The existing email check uses player and bug-report outcomes, including expiry before batching. The existing two-sample confirmation and recovery rules still apply. Check quota, sender configuration and provider health.

The `operational-email` check in `monitor.checks` is visible only through private monitoring. A pending message reaches warning at one hour and critical at 24 hours. Any recent operational failure is critical immediately on observation. Inspect this check directly during a suspected outage. It never queues another email, even on recovery. No external paging integration is enabled. A clear check after the window rolls off does not prove a later send succeeded.

## Release and retention

Apply main database migration `0022_email_failures.sql` before publishing the Worker. No archive migration is needed. The triggers record time (second precision), channel and reason on a transition from pending to a tracked failure. No message content or recipient identifiers are copied. There is no backfill because existing records lack reliable terminal times. The failure window starts at migration. The monitor prunes rows at least 24 hours old on its next successful sweep. If monitoring stops, cleanup waits until monitoring resumes.

Run `node tests/email-recovery.mjs` and `node tests/operational-monitor.mjs` for isolated checks.
