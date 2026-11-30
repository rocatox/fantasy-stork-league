# Operational verification checklist

Reviewed November 29, 2026 (Eastern). This file contains implementation guidance
only. Keep production measurements, incident details, private source metadata,
run identifiers and diagnostic reports outside tracked files and public PR prose.

## Deployed implementation

The history runner refreshes stale source metadata by stable individual ID and
rejects missing, ambiguous or mismatched identities. Pending histories participate
in bounded timer decisions; the runner prioritizes older cursors and skips a
contested bird rather than stopping the queue. Cooldowns, attempt limits, leases
and the existing runtime deadline remain. History freshness is monitored separately
from source imports.

Roster responses preserve stored GPS arrays as JSON fragments while adding portraits
and display names. Refreshed source names determine presentation; existing IDs and
original names remain available for records and searches.

These changes are merged and deployed. Isolated tests cover source identity/retry,
queue ordering and timer limits, roster round trips, renamed-label search, scoring
and notification behavior. Required build and browser CI passed. This evidence does
not prove production catch-up, CPU savings or real-provider/device acceptance.

## Remaining production verification

- Observe a scheduled cycle using the deployed runner. Account for completed and
  remaining histories, cursor advancement, retries and lease deferrals; confirm
  bounded continuation if a run leaves work. Do not force a backlog to test it.
- If the queue was already current, distinguish idle health from exercised catch-up.
  A single successful run also does not demonstrate multi-run fairness.
- Review CPU/error telemetry over actual history activity and a longer window.
  Separate Worker-wide quantiles from roster/history-route samples, account for
  analytics lag and intervening releases, and avoid causal claims from local benchmarks.
- Refresh scheduled-backup, retention, independent restore and monitoring evidence
  privately; preserve all configured stores and keep recovery tests isolated.
- Review storage and notification/email capacity before expanding the pilot.

## Release and recovery boundaries

Future changes use a feature branch and the protected-main checks. Merging runner
changes affects subsequent GitHub sync executions; Worker changes require a separate
deployment. Record the deployed revision and previous recoverable version privately.
Do not apply migrations or dispatch production jobs merely to complete this checklist.

The [current priorities](current-priorities.md) include the remaining pilot, physical
device, real-account, accessibility and language-review gates. This checklist does
not authorize a release or claim continuous production verification.
