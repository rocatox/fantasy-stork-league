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

On a budget stop, it now applies the same eligibility test to the remaining targets as it uses during normal processing. Valid checks from this slot count as complete. Failed, deferred, forced and outdated checks remain pending.

The rehearsal verified unique event IDs per account, unchanged replay and final notification points against standings. All evidence came from synthetic inputs.

## G9.3.1 and G9.3.2 study isolation

The same rehearsal also checks these cases with four of the 60 birds in one study.

- A timeout on the last shared metadata request fails all four dependent checks. The runner loads that metadata once per pass. All 56 other birds advance. A continuation retries the metadata even within the same two-hour window.
- A single three-minute GPS timeout leaves 59 successful checks. Only the failed bird needs another export.
- Two three-minute GPS failures in the same study leave two failed and two deferred checks. All 56 other birds advance. When only the original two exports continue failing, the two deferred siblings advance on the next pass. Recovery downloads the last two birds and clears the gaps without duplicate notifications.

A failed GPS export that took at least 60 seconds moves the study behind other work at the same priority. The second such failure in a pass defers further live checks from that study. Fast errors and slow successful exports do not count toward this limit. The existing request timeout and workflow retry limits still apply.

Live failure markers carry the cycle close time so the next probe after a slow failure can favor untried siblings and then the least recently failed. Older markers without a timestamp still work. A deferral never erases an earlier failure. Post-season checks yield to peers but do not use the two-failure cutoff because they do not retain live failure markers.

Multiple studies timing out together or a provider-wide rate limit can still exhaust the shared budget.

## G9.3.3 continuation order

The runner orders each season priority by the later of the last successful check and the last recorded failure. Birds with neither timestamp go first. A budget interruption leaves the previous timestamps intact. Within the current pass, a slow export yields to other studies at the same priority. Birds without a recorded failure get a turn before known retries, including siblings of the slow bird. The runner keeps the same study limit and full-season verification.

In the 60-bird rehearsal, seven exports from different studies time out. Six failures use 18 minutes and the seventh export stops at the 20-minute deadline. No committed evidence changes. With the shared allowance enabled, the interrupted export follows one reserved recovery probe on the continuation, which refreshes all 53 healthy birds. The third pass skips them and reaches three different failed birds. The seventh study leads the next window. The next two-hour window refreshes the 53 again, and recovery downloads just the seven outstanding birds. Failed checks remain visible until successful verification.
