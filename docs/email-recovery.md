# G4.3 · Delivery failures and recovery

This report records the pre-reserve baseline. The current suite includes the [G4.4.1 reserve checks](email-reserve.md) and updated expectations for competing mail.

Run `node tests/email-recovery.mjs` from the repository root on Node 22.13+ with dependencies installed. The 30 scenarios characterize existing behavior, including known gaps. A passing assertion can document a failure to recover.

The tests use the production email pump, sender, budget, queue migrations and email health queries with in-memory SQLite and a controlled clock. Synthetic player events, operational alerts and bug reports enter the queues directly or through capture triggers. HTTP stays inside the test process. The simulated provider remembers accepted keys for 15 minutes. Acceptance means the mock processed the request. Real provider behavior, inbox delivery, distributed database contention and upstream alert generation are outside this exercise.

## Recovery and duplicate prevention

- A 503 and a network failure followed by success recovered at minute 2 on all three channels. An identity lookup failure blocked player mail, while an owner alert still went through. Player mail resumed when lookup recovered.
- During a six-hour 503 outage each message attempted at minutes 0, 1, 2, 4, 7 and 11. At minute 15 the sender recorded `uncertain-expired`. Three player events spaced two hours apart consumed 18 attempts with zero acceptances. Fresh mail succeeded when service returned. The original events stayed closed.
- A lost acknowledgement produced two charged requests and one simulated acceptance per channel. Repeated attempts kept the same key and payload. At exactly 14 minutes the sender closed a delayed retry without resending. Concurrent player senders returned one busy and one accepted. Re-saving the account did not duplicate the send.
- A 401 ended delivery after one attempt. For a simulated concurrent-request 409, player and bug mail retried successfully. Owner mail ended as `provider-rejected`.
- All three channels could send at exactly 48 hours before a first attempt. One minute later, player and owner messages expired. The bug report still sent.
- An hour-long 429 cooldown held an owner alert for the hour. The original player message passed its retry window during that wait.

## Operational alert protection

The sender prioritizes a due owner alert within the shared allowance. It reserves no capacity. Each request, including a failed attempt, costs one unit.

| Starting condition | Observed outcome |
| --- | --- |
| One of 270 daily attempts left, owner and player waiting | Owner went first. Player waited until UTC midnight. |
| Player consumed the last attempt at noon UTC | Owner alert waited 12 hours until midnight. |
| Owner used the last attempt and received 503 | Closed at reset without a retry. |
| Six attempts left, no other traffic | Five failures followed by success at minute 11. |
| Six attempts left, three owner failures and three player events | Player sends used the balance during backoff. Owner alert closed at reset. |
| 8,100 attempts in the preceding 30 full days | The rolling window includes today and 31 previous UTC dates. An alert queued at noon waited 36 hours. |

The operational email health sample reported zero pending for an owner-only backlog and zero failures for an owner-only outage. Player events expiring before batching also escaped the failure count. The query counts recent batches and bug reports by creation time, so it can miss late failures.

## Suggested G4.4

1. Test reserving six attempts for one critical alert inside both caps. Protect retries through backoff and simulate multiple simultaneous alerts. Measure the added player delay against [G4.2](race-email-capacity.md). Keep hard ceilings and provider cooldowns intact.
2. Expose owner backlog, expiry before batching and terminal failures by failure time through an independent status check. Avoid recursive alerts through the same blocked sender.
3. Align handling of the specific concurrent-request 409 across senders. Preserve the ambiguity cutoff and never automatically replay uncertain messages with fresh keys.
