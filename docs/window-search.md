# Plan engineering work and owner reviews together

Open [Review planner](../index.html#reviews) in Release command or the [offline exercise](../examples/command-center.html#reviews). The planner chooses an intervention for each release and finds a schedule for the largest number of eligible reviews. [Launch windows](launch-waves.md) answers a different question. It schedules a fixed set of current or proposed releases.

## Price a fifth review

The six-service exercise starts with eight engineer-days and three half-hour slots. Up to two reviews can run in parallel. The window starts in 15 minutes, rounded up to a UTC minute. All six active releases must stay within their individual failure limits.

1. Compare **Working** and **Candidate**. Isolating Global Sign-in and Card payments fits five reviews into the same eight-day budget. Catalog search keeps its full rollout. The upper failure estimate rises from 180,000 to 355,000 even though every release meets its own limit.
2. Choose **Use working total** to cap modeled failures at 180,000. Three reviews fit. The Global Sign-in and Catalog search proposals target five-minute recovery, but both recorded rehearsals took 15 minutes. Mobile orders has expired evidence.
3. Under **Reviews by budget and window**, choose ten engineer-days and two slots. Switching Catalog search to isolation adds a fourth review. The two slots are now full.
4. Choose twelve engineer-days and two slots. Four reviews still fit, using ten days. Choose three slots at the same budget. Isolating Global Sign-in adds the fifth review. Mobile orders still needs fresh evidence.
5. Try **Replan one minute later** to cross the latest start that fits the selected number of reviews. This checks the proposed actions first, then searches all actions again at the later time. A different allocation may still work.

| Maximum modeled failures | Days available | Slots available | Reviews scheduled | Days used | Modeled failures |
| --- | ---: | ---: | ---: | ---: | ---: |
| No ceiling | 8 | 3 | 5 | 8 | 355,000 |
| 180,000 | 8 | 3 | 3 | 8 | 180,000 |
| 180,000 | 10 | 2 | 4 | 10 | 95,000 |
| 180,000 | 12 | 2 | 4 | 10 | 95,000 |
| 180,000 | 12 | 3 | 5 | 12 | 70,000 |

The exercise replays synthetic observations for isolation without extending their expiry. Operational releases need evidence that matches the proposed service, build, environment and mode. An engineer-day measures effort. The schedule assumes the interventions are in place by the time the reviews start. Confirm delivery dates and owner availability separately.

## Read the controls and exclusions

- **Engineer-days** sets the search budget. The reference plan retains its original allocation. Locked releases keep their current configuration. Per-release capacity still applies.
- **Keep every active release within its limit** includes unscheduled releases. Clearing it permits over-limit releases outside the schedule. Scheduled releases always have to pass all checks. Deferrals stay outside the schedule.
- **Max. modeled failures** applies to the sum of upper estimates across separate fault scenarios, including unscheduled releases. The calculation uses the original traffic and recovery inputs with each selected intervention. Use [Stress planner](reserve.md) to model a traffic increase or slower recovery. The total cannot predict outage frequency or count unique users.
- A **dash** means no allocation meets the constraints at that budget. A **zero** means a plan meets the limits but no eligible review fits. Check capacity, locks, individual limits, the overall ceiling and the evidence deadlines.
- **Actions and exclusions** shows the selected action for each release. Open a release to inspect the proposed inputs. The [evidence desk](evidence-desk.md) explains what blocks eligibility. More engineering time cannot renew an observation.
- The schedule uses the same [timing and conflict checks](launch-waves.md) as Launch windows. Owners, services and active upstream paths can prevent simultaneous reviews. An in-scope future observation requires a fresh check at its review time. Evidence and policy must remain valid through slot close.

Choose **Preview in B** to inspect the allocation alongside the working proposal, or save a [tentative agenda](review-agenda.md). Saving a calendar sends no invitations. These planning tools cannot approve or deploy a release. The [planning CLI](plan-reviews.md) reproduces the search for a fixed exercise time.

## How the search works

The first priority is the number of reviews that fit. Ties favor less effort, then fewer modeled failures, then fewer slots used. A larger budget need not increase spending. When two options cost the same, a lower failure total wins even if it uses one more slot.

1. Generate the permitted actions for each release. Check eligibility, evidence deadlines and active dependencies **after** applying each action. Compute the cheapest tradeoffs for every subset that could remain unscheduled.
2. Enumerate compatible groups of up to four reviews. For each slot and group, keep only effort and failure combinations that another choice cannot match or improve on both measures. A more expensive choice can still matter when it reduces the failure total.
3. Build schedules one slot at a time. For an identical set of completed reviews, a prefix using no more effort and causing no more failures can replace a later prefix. All reviews are available from the first slot and their valid windows can only close. Moving a later group earlier preserves its eligibility.
4. Complete each partial schedule with the remaining releases. Select the cheapest combination under the failure ceiling for each minimum review count. Finally choose the largest count the budget can afford. Recompute the visible calendar from the chosen actions.

The search tracks up to 4,096 subsets for twelve releases and up to 37 effort levels per subset. It prices each minimum review count across all available slot counts in one pass. A plan that covers a minimum of two reviews may also cover three. The schedule displays the full count for the selected allocation.
