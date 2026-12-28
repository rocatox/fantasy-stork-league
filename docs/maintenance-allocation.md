# G9.4.2 adaptive maintenance rehearsal

Run `node tests/race-resilience.mjs --allocation` with Node 22. This comparison uses the G9.3.6 runner from d5a8814 with local fixtures. Only the simulated maintenance loop changes. No production runner, timer, database or workflow uses this policy.

## Decision after the race pass

1. Keep normal maintenance on the last attempt, on a failed check, without fresh commits, or when the race budget did not expire with pending work. Also keep it if maintenance has less than an hour of slack after allowing for unfinished work.
2. Require two startup observations. If the last four available start delays span more than five minutes, use the ordinary schedule. The initial prototype without this guard increased the longest healthy gap from 145 to 160 minutes at 96 birds under varying delays, despite completing all 12 race windows.
3. Estimate remaining verification time from elapsed race time divided by fresh commits, multiplied by outstanding birds. Cached results do not count as throughput. Assume the last startup lag repeats. Allow 30 seconds for setup on continuations and at most 20 minutes of race work per eligible pass.
4. Find the earliest existing quarter-hour timer check after the 30-minute cooldown that leaves two minutes to finish the current job. If the remaining attempts could finish the race queue before the two-hour deadline and maintenance would otherwise overlap that check, stop starting maintenance items two minutes before it. The clock still enforces each original stage limit.

This decision cannot dispatch a job. It only changes when simulated maintenance stops taking new items. The timer still serializes workflows and allows at most three dispatches per window. Unfinished work carries forward inside its six-hour maintenance window. A batch unfinished at its boundary is a miss even if a later job succeeds.

## Experiment

Compare the current schedule, the earlier fixed 27-minute cutoff with a protected third attempt, and adaptive timing on 44 matched cases per policy. Each case starts clean. See [race resilience](race-resilience.md) for the late-June data profiles, synthetic network costs and failure model.

- Four distinct bird counts (44, 96, 144, 191) and 11 conditions each. Slow transfers use 8 seconds to first byte and 0.5 MB/s. Startup lag is constant at 0, 5, 15 or 30 minutes, or cycles through 0, 15, 5, 0, 30 and 0 minutes by dispatch.
- Additional cases include normal speed, fixed 30- and 60-second exports, slow transfers with 41.5 minutes of midnight discovery, and two six-hour disruptions with 15-minute lag and slow transfers (seven GPS sources or two metadata sources plus one GPS source).
- Each six-hour batch has 191 history checks and 136 statistics updates. Runner minutes include setup and a minute of teardown per job, rounded up per modeled day. Queue delay is excluded. These are simulated runtimes, not billed minutes.
- Count completed windows only when all birds start and finish verification inside the window. Healthy misses count each unaffected bird once per missed window. Gaps use successful completion times with day boundaries as endpoints. A complete window can still contain an overdue bird.

## Results across 132 virtual days

| Policy | Full windows / 528 | Healthy misses | Maintenance batches / 176 | Jobs | Runner minutes |
|---|---:|---:|---:|---:|---:|
| Current | 294 | 11,433 | 176 | 1,107 | 33,360 |
| Fixed | 308 | 9,964 | 167 | 1,165 | 33,956 |
| Adaptive | 316 | 11,022 | 176 | 1,136 | 33,571 |

The totals weight extreme cases equally with ordinary days. They do not forecast production frequency. Fixed timing reaches more individual birds under severe overload but loses nine maintenance batches. Adaptive timing prioritizes finishing whole windows while preserving maintenance. No adaptive case lost a full window, increased unaffected misses or lengthened the worst unaffected gap relative to the current policy. Normal conditions were identical at all four sizes.

| Birds and condition | Current to adaptive full windows | Longest healthy gap (min) | Jobs | Runner minutes |
|---|---:|---:|---:|---:|
| 44, 60-second exports | 8 → 12 | 184 → 124 | 32 → 36 | 863 → 895 |
| 96, slow + 15-minute lag | 11 → 12 | 174 → 124 | 23 → 24 | 722 → 732 |
| 96, varying lag | 12 → 12 | 145 → 145 | 24 → 24 | 732 → 732 |
| 96, seven GPS outages | 8 → 9 | 187 → 153 | 25 → 25 | 749 → 749 |
| 144, slow | 8 → 12 | 165 → 124 | 32 → 36 | 906 → 954 |
| 144, 30-second exports | 3 → 3 | 194 → 194 | 35 → 35 | 1,023 → 1,023 |
| 191, slow | 2 → 2 | 202 → 202 | 34 → 34 | 995 → 995 |

## Before implementation

Validate the inputs in observation mode first. The fixture knows the dispatch attempt, prior start delays, fresh commits and exact backlog costs. The live queue summary includes cached successes, so it cannot supply the rate directly. A production implementation would need reliable per-slot timing and attempt data, conservative estimates of remaining history and statistics costs, and a default to normal maintenance when inputs are missing or stale. Rehearse a missed timer, an in-flight maintenance request running past cutoff, the GitHub fallback and consecutive days before enabling early stops. The two-minute buffer and five-minute delay tolerance are experimental.

The fixture does not model real provider bandwidth, concurrent upstream import failures, host billing, or the exact duration of cleanup. At 96 birds with one-minute exports, even three full 20-minute race passes cannot verify the entire queue. Allocation alone cannot solve sustained overload.

## G9.4.2a observation-only review

The race runner adds fresh commit acknowledgements, same-slot cached completions, failed checks, live-only status and the workflow budget start timestamp to its normal summary. No extra timer inputs, requests, writes, permissions or workflow steps are needed. History and statistics retain their existing queue summaries. The policy runs only in local analysis and the simulation.

From the checkout, use `node scripts/observe-allocation.mjs` for the latest completed main synchronization or supply a numeric run ID from the last 30 runs. This local command requires authenticated GitHub CLI log access. It reads the selected run and at most three earlier timer logs. It prints aggregate JSON only. For offline validation use `node --test tests/allocation-observation.test.mjs` and `node tests/race-resilience.mjs --allocation`.

- `applied` is always false. `would-yield` identifies a hypothetical cutoff in UTC. `observedSecondsPastCutoff` measures time from that cutoff to the statistics summary, excluding cleanup. Work would still need to resume later. This is not a savings estimate.
- `keep` includes a reason. Check for missing or duplicate summaries, off-season runs, retries, fallback schedules, mixed queues, failed checks, inconsistent windows or unstable startup. Older logs lack the new counters. A race-current or off-season sample can still provide useful timing data.
- The timer attempt is inferred from same-slot GitHub dispatches, distinct from GitHub reruns. GitHub creation time approximates the dispatch time and can lag the actual timer. A dispatch that never produced a workflow is invisible. Startup samples expire after 12 hours. Do not use the inferred attempt as authorization to dispatch or to change a live deadline.
- Estimated race time uses fresh commits only. Maintenance demand uses actual time between race and statistics summaries plus 11 seconds per outstanding history, 10 seconds per outstanding statistics update and 10 seconds for each possible follow-on statistics update from outstanding histories. These rounded rehearsal costs and observed totals are retrospective. Actual remaining costs can differ, particularly for backfills. The analysis has information a live allocator would not have yet.
- Review representative maintenance, continuation and delayed runs before considering any enforcement. A live implementation would still require reliable attempt attribution, a prospective backlog estimator and independent safeguards for overrunning requests.
