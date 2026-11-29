# Current app priorities

Reviewed November 29, 2026. The previous November 8 list is historical and is
superseded by this document and the [current operational review](operational-readiness-2026-11-29.md).

## Before a broader release

1. **Resolve resource-limit failures.** The completed reliability window contains
   35 exceededResources outcomes. Current health is green, but endpoint/version
   attribution is unresolved because detailed telemetry access returned 403.
   A new sample found a 51 ms cold roster response. A tested serialization fix is proposed; deployment and endpoint attribution remain.
2. **Finish incremental history catch-up.** All 201 stored histories have complete
   initial imports and consistent rankings, but 52 remain on the preceding sync
   slot. The latest job hit its 22-minute budget. The follow-up implements bounded continuation/fair
   processing and history-lag monitoring; deployment and catch-up verification remain.
3. **Verify the merged source-label refresh fix in scheduled runs.** Friedel's same source ID was
   renamed with a plus sign and marked deceased. A stale-label guard caused four
   failures. He was subsequently removed by normal off-season cleanup, not caught
   up. PR #37 is merged; it refreshes metadata once and still rejects wrong identities.
4. **Run a small pilot and physical-device checks.** Test unassisted invite/join,
   scouting/drafting, Settings, slow connections and returning from background on
   iPhone Safari, Android Chrome and Zen with a real trackpad. Automated browser
   checks do not certify physical-device behavior.
5. **Native-speaker review and deferred manual checks.** Review Arabic, Spanish,
   German and French wording, especially scoring/deadlines/privacy. Real isolated
   Clerk username/photo saves, manual screen-reader/high-contrast checks and PWA
   install/update/offline behavior remain separate from mocked app tests.

## Verified or completed

- Required builds/regressions and Arabic Settings/invite coverage are merged.
- Production Arabic UI fixes are live; PR #36 was test-only and was not deployed.
- Privacy/account deletion is active; reconciliation and cleanup are current.
- All 17 approved source imports are current; the public roster has 200 birds.
- Backups, encrypted download/local restore checks and retention are functioning.
- All three D1 stores are below internal storage warning thresholds.
- Email and notification queues are empty in the reviewed samples.

Keep the free plans, private backups, individual emails without batching,
notification preferences, scoring behavior and keyboard/focus rollback intact.
Use measured request/read/write and email budgets to pace invitations. Do not
interpret spare archive capacity or a green workflow as unlimited free capacity.
