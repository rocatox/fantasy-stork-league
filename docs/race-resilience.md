# G9.3.4 race queue rehearsal

Local baseline b7c9035 (PR #133). Run with Node 22 and the installed project dependencies.

```sh
node tests/race-resilience.mjs
node tests/race-resilience.mjs --sweep
node tests/race-failure-rehearsal.mjs
```

The first two commands exercise 80 virtual June days. Each uses the current runner body, timer decision, schedule and work budgets, simulated race API state, local HTTP fixtures and an accelerated clock. The third command independently tests the actual race endpoint, scoring, recovery and notification handling with SQLite and fake providers.

## Two-hour windows completed by the deadline

Each cell counts windows in which every bird began and completed a successful check within that window. Missing a window does not necessarily mean a 150-minute warning threshold was reached. Conversely, successful checks near opposite ends of consecutive windows can be more than 150 minutes apart.

| Scenario | 44 birds | 96 | 144 | 191 |
|---|---:|---:|---:|---:|
| Normal | 12 | 12 | 12 | 12 |
| Slow network | 12 | 12 | 8 | 2 |
| Slow network and 15-minute startup delay | 12 | 11 | 4 | 0 |
| 30 seconds per GPS export | 12 | 8 | 3 | 0 |
| 60 seconds per GPS export | 8 | 0 | 0 | 0 |
| Two minutes per export for six hours, then normal | 9 | 9 | 9 | 9 |

All four modeled maintenance batches finished each day. With the six-hour slowdown the first complete refresh after normal speed returned took 20, 25, 30 and 34 minutes respectively. This includes waiting for the timer. At 44 birds the worst gap during that incident was 309 minutes. All four missed windows in the 60-second scenario at 44 birds coincided with maintenance windows.

## Six-hour outages from 04:00 to 10:00 Eastern

At normal transfer speeds two metadata outages and one simultaneous study-wide GPS outage left no unaffected birds unchecked at any of the three deadlines across all queue sizes. At 96 birds with seven GPS outages, the default mix left 30, 29 and 0 of 39 unaffected birds unchecked at the three deadlines. The longest gap among them was 409 minutes. After access returned every bird refreshed within 25 minutes. With slow transfers and a 15-minute startup delay the counts were 17, 32 and 39 and recovery took 70 minutes.

The sweep varies which studies fail, using four overlapping groups at each outage size. At 96 birds, zero of four groups had unaffected birds miss deadlines with three to five GPS outages, three of four did with six, and all four did with seven. At 44 birds the normal-speed sweep had no unaffected misses. However, seven study outages plus a slow network and late startup left 2, 7 and 0 of 9 unaffected birds unchecked at the respective deadlines.

Six full three-minute timeouts alone leave at most two minutes of a 20-minute pass. Per-study limits protect against one slow source. They cannot reserve time across multiple failing sources. The following comparison uses the same fixtures with a shared allowance and rotating probes.

## Assumptions and limits

- Counts are distinct birds after league overlap. The first 44 preserve anonymous study grouping. Growth distributes additional birds across 17 studies. The 191-bird case is a stress ceiling.
- Transfer costs use five rounded synthetic late-June size and parse profiles. Normal assumes 1.5 seconds to first byte and 2 MB/s, slow assumes 8 seconds and 0.5 MB/s. Fixed export times exclude metadata. Network timing is injected, with small fixture bodies. This does not measure live bandwidth, CPU or database limits.
- Each simulated day starts clean. The timer includes cooldown, up to three dispatches per two-hour window, serialized jobs and one minute of teardown. No optional GitHub fallback. Initial study work uses 1,787 seconds at midnight, 209 or 224 seconds otherwise. History and statistics model 191 archive checks and 136 recalculations every six hours. Outages affect race requests only. Previously acquired metadata remains usable across the incident boundary.
- Output lists dispatches, race budget stops, full windows, unaffected birds, missed unaffected checks at the three deadlines, maximum gaps in minutes including day edges, minutes from 10:00 until every bird has a new successful check, maintenance batches, exports using pre-outage metadata during a metadata outage and per-window missing counts. A refresh across multiple windows does not imply simultaneous coverage.
- The harness checks leases, duplicate successful exports, study limits, pending counts and successful recovery. Actual production scheduling jitter, provider-wide rate limiting, concurrent failures in upstream study import and real notification delivery are outside this model.


## G9.3.5 and G9.3.6 local comparison

Both commands ran on the same 80 simulated days. Counts below are missed checks of unaffected birds, summed across three two-hour windows. The same bird can count more than once. The slow outage scenarios include a 15-minute startup delay.

| Scenario | Birds | Before | After | Full refresh after access returns, minutes |
|---|---:|---:|---:|---:|
| Seven GPS outages, slow | 44 | 9 | 0 | 38 to 50 |
| Seven GPS outages, normal | 96 | 59 | 0 | 25 to 25 |
| Seven GPS outages, slow | 96 | 88 | 0 | 70 to 85 |
| Three mixed outages, slow | 144 | 62 | 10 | 101 to 101 |
| Seven GPS outages, slow | 191 | 263 | 23 | 188 to 213 |
| Three mixed outages, slow | 191 | 223 | 124 | 214 to 188 |

Across the separate 40-day source selection sweep, missed checks for unaffected birds fell from 242 to zero. No-outage rows were identical. All modeled maintenance windows completed. The longest gap for an unaffected bird at 96 birds with seven GPS outages fell from 409 to 151 minutes at normal speed and from 425 to 187 minutes under slow conditions. A successful window can still contain a gap long enough to trigger a warning.

Protecting healthy studies can increase the wait for a recovering source. The 191-bird slow seven-outage case had a worst gap of 813 minutes across all birds, up from 727. The nine-minute threshold controls new high-risk work in a normal pass. It does not shorten the existing request timeout, guarantee spare capacity on the first encounter with an outage, or resolve uniform slowdowns. The current runner includes the recovery probe in its normal queue. It makes no extra requests for it.

## Race verification reserve

Run `node tests/race-resilience.mjs --reserve` to compare 15 matched pairs of virtual days under slow transfers. This uses the original maintenance limits, the real race runner and a simulated discovery backlog. The first protected pass stops study work at minute 33. The model allows 30 seconds for handoff and carries all remaining discovery time into the next pass. The ordinary study cap remains 42 minutes on continuations. Adaptive maintenance stays observation-only.

| Birds and scenario | First pass before → after | By 02:00 Eastern | Complete windows out of 12 |
|---|---:|---:|---:|
| 44, ordinary | 44 → 44 | 44 → 44 | 12 → 12 |
| 44, prolonged | 19 → 44 | 44 → 44 | 12 → 12 |
| 44, delayed | 19 → 44 | 44 → 44 | 12 → 12 |
| 96, prolonged | 19 → 45 | 75 → 96 | 11 → 12 |
| 96, delayed | 19 → 45 | 69 → 69 | 10 → 10 |
| 96, extended | 19 → 45 | 75 → 73 | 11 → 11 |
| 144, prolonged | 19 → 45 | 75 → 101 | 8 → 8 |
| 144, delayed | 19 → 45 | 69 → 69 | 4 → 3 |
| 144, delayed with later outages | 19 → 45 | 69 → 69 | 3 → 2 |

Ordinary discovery takes 1,787 seconds, prolonged takes 2,500 seconds and extended takes 4,200 seconds. Delayed cases add 15 minutes per dispatch to prolonged discovery. Mixed cases also include two metadata outages and one GPS outage from 04:00 to 10:00. All 30 days finished their four maintenance batches. For prolonged discovery the last study finished around 01:21 instead of 00:53, or 01:51 instead of 01:08 with delayed startup. The 144-bird delayed cases illustrate the cost of shifting more study work to continuations. A larger first pass cannot guarantee better daily coverage.

The virtual days assume a resumable backlog and fixed costs. They do not simulate lost partitions, cold metadata reloads or every timing overrun. Run `node --test tests/race-reserve.test.mjs tests/discovery-checkpoint.test.mjs` for the bundled study runner, real checkpoint encoding, simulated source failures, failed saves, expiration and resumption. The 15-minute target covers workflow time, not time remaining until a slot boundary after a late start. No live imports or scoring changes are required for these checks.

## G9.4.4b–c continuation timing and recovery

Run `node tests/race-resilience.mjs --continuation` with Node 22. Run `node --test tests/race-reserve.test.mjs tests/discovery-checkpoint.test.mjs tests/sync-timer.test.mjs tests/sync-budget.test.mjs tests/allocation-observation.test.mjs` for companion coverage, including broken CSV, lease release, expiry and metadata changes. No production policy changes.

The June fixture uses the real timer decision and race runner with synthetic costs. It dispatches at 11, 26, 41 and 56 minutes past each hour plus 34 seconds. Attempts remain capped at three with a 30-minute cooldown. The first study pass reserves race time as in #136. After 23 minutes including setup, the real importer reads 215 synthetic individuals, three metadata requests at two seconds each and four seconds per GPS partition. The 33-minute cutoff interrupts partition 149. The simulated API retains compressed checkpoints in memory.

| Recovery | Partitions restored | GPS requests on successful retry | Virtual recovery time |
|---|---:|---:|---:|
| Same window | 148 | 67 | 4m 34s |
| Last save rejected | 144 | 71 | 4m 50s |
| New window | 0 | 215 | 14m 26s |

Each retry includes six seconds for metadata. All three produced the same 215 birds and valid row counts as a cold import, ignoring sync timestamps. A checkpoint-unavailable warning is intentional in the lost-save cases. Costs exclude real storage latency, CPU and changing GPS data.

The remaining studies are a divisible 34-minute backlog (four minutes in the short control). A partial stage costs 30 seconds to hand off. This approximates progress across other studies, not the recovery of another partitioned export. The fixture does not model competing manual runs, timer jitter, additional source retries or repeated metadata for that backlog.

Compare three policies only in this harness. The baseline retains 42 minutes on continuations. With pending race work on a same-window continuation, early stops study work 16 minutes before the earlier of workflow minute 49 and the Eastern boundary, allowing a minute for handoff. Finish lets the checkpointed study use its ordinary deadline first, then applies that cutoff to remaining discovery. A separate assertion checks the shortened March 14 window. Adaptive maintenance stays off.

Each policy runs 27 virtual days with 44, 96 and 144 birds. Cases include short and long backlogs, a repeating 6/423/6-second startup pattern inspired by the observed outlier, fixed 5/15/30-minute delays, varying 0/15/5/0/30/0-minute delays, and two additional 15-minute cases with a failed final save or later metadata and GPS outages. Output columns give birds verified by 02:00, complete windows, healthy bird-window misses, longest healthy gap in minutes, discovery completion minute after midnight, partitions restored at final success, early stops, jobs and completed maintenance batches.

| Across matched scenarios | Baseline | Early | Finish |
|---|---:|---:|---:|
| First window checks | 1,369 | 1,929 | 1,869 |
| Complete windows / 324 | 235 | 235 | 235 |
| Healthy bird-window misses | 3,229 | 2,997 | 2,857 |
| Maintenance batches / 108 | 108 | 108 | 108 |
| Dispatches | 608 | 608 | 610 |

These equally weighted stress cases are not a forecast. Each miss counts one unaffected bird without a verification both started and completed in the window. The finish policy reduced misses in 13 cases and increased them in one. For 96 birds with 15-minute delays, first-window checks rose from 45 to 79 and the longest gap fell from 192 to 150 minutes, but discovery finished at 03:31 instead of 02:21. Early reached 89 but lost its checkpoint and finished discovery at 04:19. At 30-minute delays all policies lost the first checkpoint before resumption.

Both alternatives gained one complete window each at 144 birds with fixed 15-minute delays and with a lost save, but lost one each with varying delays and with later outages. Finish increased healthy misses from 231 to 241 in the latter. Keep the baseline pending tests of more realistic remaining study costs and limits on discovery delay.

## G9.4.4d selective continuation

The fourth column of policies in `--continuation` exercises the runner budget after the first interrupted study commits. The virtual timer supplies the second attempt, pending work and recent progress. The isolated snapshot and runner tests cover the actual database hints, failed gaps, multiple checkpoints, stale hints, manual runs and reruns. The simulator uses a single dense checkpoint and one aggregate backlog. It checks the shortened spring window separately.

| Birds and long backlog | Verified by 02:00, baseline → selective | Healthy misses, baseline → selective | Discovery finish, Eastern |
|---|---:|---:|---:|
| 96, no delay | 69 → 89 | 27 → 7 | 01:51 → 02:19 |
| 96, outlier pattern | 49 → 72 | 47 → 24 | 01:58 → 02:36 |
| 144, no delay | 69 → 89 | 176 → 139 | 01:51 → 02:19 |
| 144, outlier pattern | 49 → 72 | 197 → 168 | 01:58 → 02:36 |

The other 23 matched days were unchanged, including all 44-bird cases. Across 27 days per strategy, first-window checks increased from 1,369 to 1,455 and healthy misses fell from 3,229 to 3,120. Both recorded 235 complete windows out of 324, 608 dispatches and all 108 maintenance batches. The 30-minute study floor and 10-minute minimum useful race time are design choices. The 45-minute regression threshold applies to the measured scenarios only. Late starts can still expire checkpoints or defer verification beyond a slot. Adaptive maintenance stays observation-only.
