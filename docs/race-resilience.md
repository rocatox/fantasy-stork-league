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
