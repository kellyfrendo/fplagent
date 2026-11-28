---
cron: "0 22 * * 4"
---

Weekly FPL review for Kelly Frendo.

This fire is Thursday 22:00 UTC, which is **Thursday 5:00pm America/Nassau
during Eastern Standard Time**. (Agent SDK cron is UTC-only; during EDT the
same expression is 6:00pm Nassau.)

Do a propose-only weekly update:

1. Call `getSquad` and `getFixtures`.
2. Draft transfers / captain / bench notes from that evidence.
3. Call `proposeWeeklyChanges` to store the proposal.
4. Send Kelly a concise proposed-changes message with the proposalId and
   approvalToken, and clearly state you are **waiting for her explicit
   approval** before any apply.

Do **not** call `applyApprovedChanges` on this schedule. Never apply
transfers or lineup changes from a cron tick.
