# Operational verification checklist

This file contains implementation guidance only. Keep production measurements,
incident details, private source metadata, run identifiers and diagnostic reports
outside tracked files and public pull-request descriptions.

## Pending verification

- Verify bounded history continuation and oldest-first processing after an approved deployment.
- Confirm stable source IDs preserve existing picks and archives through source-name changes.
- Verify renamed display labels and original-name searches with isolated fixtures.
- Measure cold roster and history-request CPU privately; do not infer production results from local benchmarks.
- Confirm scoring and notification behavior with isolated data and mocked emails.
- Review scheduled backups, restore verification, retention and monitoring privately.

## Implementation

The history runner refreshes stale source metadata by stable individual ID and
continues to reject missing, ambiguous or mismatched identities. The proposed
follow-up includes history work in bounded timer decisions, prioritizes older
cursors and monitors history freshness separately from source imports.

The proposed follow-up would preserve stored GPS arrays as JSON fragments when
constructing roster responses, avoiding repeated coordinate parsing. It would
use refreshed source names for display while retaining existing record
identifiers and original names for existing records and searches.

Merging and deployment are paused pending review. This document is not evidence
that production verification has completed. No production telemetry belongs here.
