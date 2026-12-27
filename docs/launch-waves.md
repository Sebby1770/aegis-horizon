# Schedule owner reviews

Open **Launch windows** in [Release command](../index.html#waves). Use **Current** to schedule the original inputs or **Proposed** to check the selected allocation. This view suggests tentative review times. Each owner still needs to check the evidence and make a decision. Aegis never deploys a release or sends calendar invitations.

## Try the six-service exercise

1. The default window begins in 15 minutes. Checkout API and Funds transfer share the first 30-minute slot. Catalog search follows in the second. Select a service to inspect its inputs in Release review, or download its scenario when offline.
2. Change **Maximum slots** to one. Two reviews fit. Set **Parallel reviews** to one and only one review fits. Choose **Allow 3 slots** to schedule all three.
3. Set **Start in** to 24 hours. All three eligible reviews lose their evidence before that window. Inspect **Outside the window** to distinguish expiring evidence from existing holds. Choose **Try the earliest start** or **Reset window**.
4. Choose **Download calendar (.ics)**. The calendar contains one private, tentative event per scheduled review. The event number matches the release number on the schedule. Names and builds are optional. Owners, evidence, source material and unscheduled reviews are omitted. Remove older snapshots before importing a replacement. A calendar app may sync imported events to other devices.

The portable exercise supports the same scheduling and calendar controls. Loading a portfolio or resetting the exercise restores the default timing and the private export setting.

Choose **Plan work for this window** to test alternative allocations against the same timing in [Review planner](window-search.md). It starts from the working proposal, even if the fixed window is displaying Current.

## How the schedule is chosen

The starting time rounds up to a UTC minute and adds the selected delay. Controls support up to 12 consecutive slots and four parallel owner reviews. A slot represents time set aside for an owner review. Its duration is independent of recovery time or engineering effort. The relative window advances with the evaluation clock, so confirm the UTC times before saving a calendar.

Only releases eligible at evaluation can enter the schedule. Their inputs must remain valid through the end of the slot. Expiry at that instant fails the check. Traffic data remains valid at exactly 24 hours old. The planner checks policy dates, the last current support for each evidence claim and the release evaluator at the last admissible close. A future in-scope observation triggers a fresh check at its review time, even if another observation would remain valid.

A group cannot contain the same owner, two builds of one service, a shared active dependency target or a review of another member’s active upstream. This includes active optional dependencies. Names are normalized for case, Unicode and whitespace. Matching is conservative across environments. Review the supplied catalog and owner fields for missing aliases and unrecorded dependencies before using the schedule.

The planner examines every feasible grouping of up to 12 releases using subset dynamic programming. It maximizes the number of reviews, then minimizes the number of slots. It favors earlier cutoffs, then portfolio order, when selecting among tied subsets. The schedule assumes owners are available from the first slot. It does not read calendars, reserve engineers or infer a deployment order.
