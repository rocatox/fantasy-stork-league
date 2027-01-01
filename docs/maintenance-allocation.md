# Adaptive maintenance observations and rehearsals

## G9.4.5a cutoff safety

The local advisor reports hypothetical cutoffs with `applied: false`. The production timer and maintenance runners do not import this policy. No scheduler or live maintenance deadline changes.

Run `node --test tests/allocation-observation.test.mjs tests/sync-timer.test.mjs tests/sync-budget.test.mjs` and `node tests/race-resilience.mjs --cutoff-safety` with Node 22. Each JSON line contains the bird count, scenario, ordinary maintenance, previous advice and revised advice in that order. The historical `--allocation` rehearsal below uses the frozen comparator in `tests/allocation-baseline.mjs`.

Keep maintenance on the usual schedule when study completion is uncertain, startup samples span more than two minutes, or an existing safeguard applies. Use the slowest sampled start and one minute for setup. Find the earliest timer check after cooldown that leaves at least four minutes for cleanup and an in-flight item. Recommend a cutoff four minutes before that check only if the estimated race queue still fits after losing one 15-minute opportunity. Round the interval between projected attempts up to the next timer check, allowing for startup, setup, verification and cleanup.

The comparison uses the selective checkpoint strategy from #137 and slow synthetic transfers for 44, 96 and 144 birds. Eleven cases per size cover ordinary starts, five-minute delays, three-minute cleanup, missing checks at minutes 11, 41, 56 or 71 of the later six-hour batches, gradual startup drift, sudden spikes, varying delays up to 30 minutes and simultaneous outages. Missing checks occur at fixed clock times in all policies. Only checks that would have dispatched count as missed. Different policies can therefore lose different numbers of dispatches.

| Across 33 days per policy | Ordinary | Previous advice | Revised advice |
|---|---:|---:|---:|
| Complete windows / 396 | 314 | 327 | 338 |
| Healthy bird-window misses | 2,527 | 2,216 | 1,939 |
| Completed maintenance batches / 132 | 132 | 132 | 132 |
| Missed eligible dispatches | 18 | 18 | 27 |
| Actual simulated dispatches | 776 | 803 | 816 |
| Runner minutes | 25,261 | 25,414 | 25,567 |

At 144 birds with five-minute startups and three-minute cleanup, ordinary maintenance and revised advice completed seven windows each. Previous advice completed four. With one-minute cleanup the same comparison was seven, eight and ten respectively. The extra buffer trades some upside for protection against delays. All 44-bird cases kept ordinary timing.

These equally weighted scenarios are stress tests. Cleanup durations are assumptions. A separate timer test shows how five-minute cleanup can still miss the target. The estimate cannot guarantee coverage through consecutive missed checks, unexpected source outages or long-running requests. The simulator knows the timer attempt and backlog while the local log reader infers them retrospectively. Keep live allocation disabled pending prospective estimates and race-season observations.

## G9.4.2 historical rehearsal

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

The historical comparison used exact backlog costs and timer ordinals. Its two-minute buffer and five-minute delay tolerance have been superseded by G9.4.5a. The current observer requires the additional inputs described below.

The fixture does not model real provider bandwidth, concurrent upstream import failures, host billing, or the exact duration of cleanup. At 96 birds with one-minute exports, even three full 20-minute race passes cannot verify the entire queue. Allocation alone cannot solve sustained overload.

## G9.4.2a observation-only review

The original race summary includes fresh commit acknowledgements, same-slot cached completions, failed checks, live-only status and the workflow budget start timestamp. See G9.4.5b for the additional pre-work sample and timer input.

From the checkout, use `node scripts/observe-allocation.mjs` for the latest completed main synchronization or supply a numeric run ID from the last 30 runs. This local command requires authenticated GitHub CLI log access. It reads the selected run and at most three earlier timer logs. It prints aggregate JSON only. For offline validation use the G9.4.5a commands above.

- `applied` is always false. `would-yield` identifies a hypothetical cutoff in UTC. `observedSecondsPastCutoff` measures time from that cutoff to the statistics summary, excluding cleanup. Work would still need to resume later. This is not a savings estimate.
- `keep` includes a reason. Check for missing or duplicate summaries, off-season runs, retries, fallback schedules, mixed queues, failed checks, inconsistent windows or unstable startup. Older logs lack the new counters. A race-current or off-season sample can still provide useful timing data.

## G9.4.5b prospective estimates and timer attribution

The Cloudflare timer sends its recorded UTC dispatch timestamp in the optional `timer_dispatch` workflow input. Only original timer jobs request the observation during normal history processing. The authenticated history queue checks the timestamp against both the recorded dispatch and acceptance, confirms the Eastern slot and returns the stored attempt number (1–3). The observer also checks ordering against GitHub creation time, runner startup and the sample time. GitHub reruns and fallback schedules cannot supply timer attempts. Missing workflows no longer renumber later attempts. The timestamp correlates records and grants no privileges.

The runner records an aggregate `allocation-queue-summary` before the first history download. The estimate allows 11 seconds per queued history plus 10 seconds per distinct bird that already needs statistics or could need them after history changes. It counts overlap once. For 191 histories and 80 pending statistics entirely within those histories the estimate is 4,011 seconds. These are rounded planning costs, independent of later processing duration. Backfills, retries, changing queues and variable provider speed can make the actual cost differ. Backfills suppress early-stop advice.

The preflight reuses the history queue request, adds one timer-state lookup and, on a matched active queue, one pending-statistics query. A sealed maintenance window reports zero work. No extra tables, writes, workflow dispatches or deadline changes are needed. A failed diagnostic lookup omits the observation and normal processing continues. The advisor still runs locally against completed logs. It verifies the recorded estimate and uses later summaries for consistency checks and observed timings. Compare estimated and observed seconds directly only when both queues finished.

Older logs can still report stage timings. A missing or stale match, incomplete studies, inconsistent counts, or insufficient verified startup samples keeps ordinary maintenance. Observe several normal, delayed and continuation runs before reassessing. The workflow must accept the optional dispatch input before deploying the updated Worker. If rolling back both, revert the Worker first.

Run `node --test tests/allocation-observation.test.mjs tests/sync-timer.test.mjs tests/sync-runners.test.mjs` and `node tests/history-storage.mjs` locally.
