# G9.2.4–G9.2.5 race synchronization failure rehearsal

The baseline used PR #130, commit `a7be8b9`. The second run included both G9.2.5 fixes. No production data, provider requests, or real emails were used in the rehearsal.

## How to repeat it

From the app root with the project dependencies installed and Node 22.16 or compatible, run `node tests/race-failure-rehearsal.mjs`. The script builds isolated modules under `.runner/race-failure-rehearsal`, uses an in-memory SQLite database and a virtual clock, and prints the run summaries, per-slot counts and owner notice timeline. An unexpected request cannot reach an external service. The script asserts the notice sequence and compares each queue summary with the saved pending count, current results and per-bird gap records.

The fixture uses three overlapping leagues with 2, 8 and 8 managers, six picks per manager, 60 distinct birds and 17 simulated studies. It runs the real runner, race endpoint, notification processing, operational monitor and operational email sender with simulated responses. It injects workflow results, time and transfer costs. The sustained slowdown uses the timer decision function with the normal three-dispatch cap. It does not simulate GitHub scheduling delays, provider throughput, or Worker resource limits. The scenarios are stress tests, not forecasts.

## Results

| Scenario | Verified behavior |
| --- | --- |
| Successful workflow with work left | At 24 seconds per target the first pass checked 49 of 60 birds. The remaining 11 were deferred. No warning at 140 minutes. Two consecutive overdue observations with an injected retry-limit status generated one owner alert. The continuation downloaded only those 11 birds. |
| Delayed score update | One league received an arrival without points while another league with the same bird received 48 provisional points. Each of the eight managers in the delayed league received the scoring update after reconciliation. Keeping a terminal event queued held the recovery notice until processing finished and two clear observations followed. |
| Access denied for one study | Four birds failed in each of three slots. All 56 others continued to refresh. One alert covered the 4½-hour simulated incident. Restoring access required four downloads. An earlier arrival moved a previously leading bird from 48 to 47 points in one league while its other league retained 48. |
| Interrupted close | Disconnected before submitting cycle-end after 49 commits. Expiry released the interrupted cycle. The retry fetched only 11 birds. Scores included a 10.5-point tie, no locks or pending reconciliation remained, and the failed workflow produced a recovery notice. |
| Sustained backlog | At two simulated minutes per bird each pass checked ten birds. Three passes per two-hour slot covered 30 birds without repeating a download in that slot. After three slots a normal pass cleared all work. Final account snapshots matched standings. |
| All race sources denied for 24½ hours | With separate study and history telemetry held healthy, all 60 race checks failed for 13 consecutive runs. All previously committed results were preserved. One critical alert, one reminder exactly 24 hours later and one automatic recovery were delivered to the mock provider. No extra player events appeared. |

## G9.2.5 comparison

| Measure | Baseline | After changes |
|---|---|---|
| Six-hour slowdown | Three warnings, three critical notices and one recovery | One warning, one critical escalation and one recovery |
| Remaining birds in each of three windows | 50, 50, 50 | 50, 40, 30 |
| All-source outage | One critical alert, a reminder after 24 hours and one recovery | Unchanged |

The retry allowance resets each slot. The monitor continues to record the current race severity and retains the highest severity already sent until recovery. A lower-severity daily reminder does not reset that history. Two healthy observations clear the race alert, allowing a new incident to warn again.

The runner checks older birds first. On a budget stop, it now applies the same eligibility test to the remaining targets as it uses during normal processing. Valid checks from this slot count as complete. Failed, deferred, forced and outdated checks remain pending.

The rehearsal verified unique event IDs per account, unchanged replay and final notification points against standings. All evidence came from synthetic inputs.
