# G4.2 · Race email capacity

The table below records the pre-reserve baseline. The current simulation includes the [G4.4.1 operational reserve](email-reserve.md), with before-and-after delay measurements in that report.

Run `node tests/race-email-capacity.mjs` from the repository root with Node 22.13+ and installed dependencies. The test prints one JSON record per scenario and fails on a mismatch. All clocks, managers, standings, Clerk responses and Brevo responses are synthetic. SQLite runs in memory. No credentials or external services are used.

## What is measured

The simulation calls the production notification reconciler from a baseline of already-drafted leagues. It passes synthetic changes to the reconciler and uses the real account capture triggers, shared email budget, sender, retries, expiry and minute pump. It checks expected fan-out independently, verifies unique event IDs and accepted send keys, and checks all daily and rolling budget windows. It advances one minute at a time while mail is pending, skipping empty periods. The separate notification-season, notification-email and race-cycle-notifications suites cover upstream event generation and interrupted delivery.

Time is in minutes from event creation and immediate queue insertion to mock provider acceptance. A tick coincides with the burst, so allow up to another minute of timer alignment. The estimates exclude GPS publication lag, time until the next two-hour sync, sync runtime, upstream fan-out, network latency and mailbox processing. Each tick allows up to six jobs. All simulated accounts are distinct, hold six birds each and have verified addresses. Owner mail shares the same budget. Prior consumption is explicitly seeded in the quota cases. The 270-attempt day resets at UTC midnight. The rolling cap is 8,100 attempts across today plus 31 prior UTC dates.

## Scenarios

The December 20 audit showed 5 of 15 notification accounts enabled own-race email and 3 enabled league-wide email. These are small-sample marginal rates. The pilot uses three hypothetical five-person leagues. Larger cases round the corresponding counts. By default all league-wide subscribers also enable own updates. The less-overlap pilot and mixed case instead have one and five league-only subscribers, respectively. League-wide includes own updates once. Final results require own updates.

All burst cases start at noon UTC unless noted. Arrivals are common to every league except the distributed case, which rotates 48 picks per league across a 191-bird pool. The latter is one illustrative allocation, not an estimate of draft popularity. The four-sync case splits the same 20 arrivals evenly over noon, 14:00, 16:00 and 18:00 UTC.

The season cases span 36 days. Every pick migrates and arrives, with a shared arrival wave on day 16 and the other changes on two-hour boundaries. Two birds have revised scores, followed by final results. This deliberately exercises high participation and assumes reliable standings. Fewer arrivals would reduce volume. More revisions, multiple memberships and larger simultaneous waves could increase it.

The limited and midnight cases start with 250 attempts used, at noon and 23:50 UTC respectively. The rolling case starts after 30 consecutive days of 270 attempts. The timer gap skips 30 minutes. The 429 case injects a single rate-limit response with a five-minute retry delay.

## Local results

Size means leagues × managers. Opt-ins are own / league-wide counts. Wave counts unique birds in the main burst. Wait percentiles and counts over one hour include accepted messages only. Peak is pending mail before a sending tick.

| Case | Size | Opt-ins | Wave | Peak | Emails | Accepted | Expired | p95 min | Max min | Over 1 h |
|---|---|---|---:|---:|---:|---:|---:|---:|---:|---:|
| pilot | 3×5 | 5/3 | 12 | 42 | 42 | 42 | 0 | 6 | 6 | 0 |
| pilot less overlap | 3×5 | 5/3 | 12 | 44 | 44 | 44 | 0 | 6 | 7 | 0 |
| small | 3×4 | 4/2 | 8 | 20 | 20 | 20 | 0 | 3 | 3 | 0 |
| typical | 5×6 | 10/6 | 12 | 80 | 80 | 80 | 0 | 12 | 13 | 0 |
| typical season | 5×6 | 10/6 | 12 | 80 | 503 | 503 | 0 | 9 | 13 | 0 |
| large season | 10×8 | 27/16 | 20 | 349 | 1731 | 1731 | 0 | 43 | 733 | 79 |
| large | 10×8 | 27/16 | 20 | 349 | 349 | 349 | 0 | 730 | 733 | 79 |
| four syncs | 10×8 | 27/16 | 20 | 88 | 349 | 349 | 0 | 370 | 373 | 79 |
| distributed | 10×8 | 27/16 | 20 | 89 | 89 | 89 | 0 | 14 | 14 | 0 |
| mixed opt-in | 10×8 | 27/16 | 20 | 364 | 364 | 364 | 0 | 732 | 735 | 94 |
| moderate | 8×8 | 21/13 | 20 | 281 | 281 | 281 | 0 | 44 | 721 | 11 |
| high interest | 5×6 | 15/12 | 12 | 150 | 150 | 150 | 0 | 23 | 24 | 0 |
| own only | 10×8 | 27/0 | 20 | 68 | 68 | 68 | 0 | 10 | 11 | 0 |
| full opt-in | 5×8 | 40/40 | 24 | 960 | 960 | 810 | 150 | 2198 | 2204 | 540 |
| limited | 5×6 | 10/6 | 12 | 80 | 80 | 80 | 0 | 729 | 729 | 60 |
| midnight | 5×6 | 10/6 | 12 | 80 | 80 | 80 | 0 | 19 | 19 | 0 |
| timer gap | 5×6 | 10/6 | 12 | 80 | 80 | 80 | 0 | 42 | 43 | 0 |
| 429 | 5×6 | 10/6 | 12 | 80 | 80 | 80 | 0 | 17 | 18 | 0 |
| rolling | 5×6 | 10/6 | 12 | 80 | 80 | 80 | 0 | 2172 | 2173 | 80 |

## Interpretation

- League-wide demand scales with the number of subscribed managers in each league holding each affected bird. Compare the distributed, large and own-only cases before projecting from headcount.
- The large season's p95 masks the 79 emails held until the next UTC day. Spreading those arrivals over four cycles shortens waits but leaves total daily demand unchanged.
- The full opt-in stress case spans three daily allowances before the 48-hour expiry. The remaining 150 messages expire without a send. With a different start time, available attempts and competing owner mail, losses can differ.
- The rolling limit released after 36 hours in the simulated window. The timer gap and provider cooldown recovered without duplicates. Neither is a test of sustained outages.
- For planning, count attempts already spent and reserve room for operational mail and retries. Investigate unbatched expirations and owner alerts blocked behind a spent shared allowance before relying on race-day email for urgent updates. Keep in-app race updates available independently.
