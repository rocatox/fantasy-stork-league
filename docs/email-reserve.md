# G4.4.1 · Operational email reserve

Only operational messages, including recovery notices, can use the final six attempts of either shared window. Player and bug-report sends wait at 264 daily or 8,094 rolling attempts. All traffic counts toward both thresholds, including earlier operational mail. The six protected attempts are shared across incidents and can cover one full retry sequence. Hard exhaustion, provider cooldowns and the ambiguity cutoff still apply.

The minute pump checks for due operational mail before deciding whether to dispatch. Each sender checks its own allowance under the shared lease, including when another job used the last standard attempt during the same tick.

## Local checks

Run `node tests/email-recovery.mjs` and `node tests/race-email-capacity.mjs` from the repository root with Node 22.13+ and dependencies installed. The recovery suite also runs under `npm test`. It uses a simulated clock, SQLite in memory and mocked HTTP.

- With six attempts left and three competing player messages, five operational failures followed by success consumed six attempts by minute 11. The players resumed at midnight.
- With seven attempts left, one standard message sent and the second waited. Six operational messages then sent and the seventh waited. Both queues resumed in priority order after reset. Tests cover both windows, both standard channels and direct sender calls.

## Player delay comparison

Identical [G4.2 workloads](race-email-capacity.md) before and after the reserve. Each changed cell shows baseline → reserve. Times are minutes to simulated acceptance. Expired messages are excluded from delay metrics.

| Scenario | Queued | p95 | Maximum | Over 60 min | Expired |
| --- | ---: | ---: | ---: | ---: | ---: |
| pilot | 42 | 6 | 6 | 0 | 0 |
| pilot less overlap | 44 | 6 | 7 | 0 | 0 |
| small | 20 | 3 | 3 | 0 | 0 |
| typical | 80 | 12 | 13 | 0 | 0 |
| typical season | 503 | 9 | 13 | 0 | 0 |
| large season | 1731 | 43 | 733 → 734 | 79 → 85 | 0 |
| large | 349 | 730 → 731 | 733 → 734 | 79 → 85 | 0 |
| four syncs | 349 | 370 → 371 | 373 → 374 | 79 → 85 | 0 |
| distributed | 89 | 14 | 14 | 0 | 0 |
| mixed opt-in | 364 | 732 → 733 | 735 → 736 | 94 → 100 | 0 |
| moderate | 281 | 44 → 720 | 721 → 722 | 11 → 17 | 0 |
| high interest | 150 | 23 | 24 | 0 | 0 |
| own only | 68 | 10 | 11 | 0 | 0 |
| full opt-in | 960 | 2198 → 2197 | 2204 → 2203 | 540 → 528 | 150 → 168 |
| limited | 80 | 729 → 730 | 729 → 730 | 60 → 66 | 0 |
| midnight | 80 | 19 → 20 | 19 → 20 | 0 | 0 |
| timer gap | 80 | 42 | 43 | 0 | 0 |
| 429 | 80 | 17 | 18 | 0 | 0 |
| rolling | 80 | 2172 | 2173 | 80 | 0 |

The moderate case crosses the 5% delayed threshold. Six additional messages wait until midnight, moving the 95th percentile from 44 minutes to 12 hours. In the full opt-in stress case, fewer accepted messages exceed an hour because 18 additional messages expire over three daily allowances. This is a loss of coverage.
