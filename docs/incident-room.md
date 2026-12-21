# Rehearse a shared incident

Open **Incident room** from [Release command](../README.md) or the [offline exercise](../examples/command-center.html). A fault starts at the same time across the selected releases. You can change the detection delay, available response teams and dispatch priority. The exercise uses copies of the current or proposed inputs and never runs a rollback.

## Run a two-minute drill

1. Choose **Current** and **Reset incident**. The six-service example has two teams and detects the fault after two minutes.
2. Select **List order**. Press **Play** and watch which releases are still waiting for a team. Click a release name to jump to its restoration time. The scrubber also accepts arrow keys, Home and End.
3. Select **Optimized order**. The failure total drops, but Global Sign-in waits behind Card payments and crosses its limit. The amber line marks the point where a release uses up its allocation.
4. Switch **Optimize for** to **More limits met**. Global Sign-in now starts immediately at detection. One additional release meets its limit at the cost of 2,000 more modeled failures.
5. Bring **Detection delay** down to one minute. Card payments now restores at minute three, exactly at its allocation. All six fit their numerical limits. Review the supporting observations separately in **Evidence desk**.

| Dispatch strategy for the current inputs | Teams | Detection | Modeled failed requests | Within limit |
| --- | ---: | ---: | ---: | ---: |
| List order | 2 | 2 min | 282,750 | 5 of 6 |
| Fewer failures | 2 | 2 min | 199,830 | 4 of 6 |
| More limits met | 2 | 2 min | 201,830 | 5 of 6 |
| One team per release | 6 | 2 min | 174,500 | 5 of 6 |
| More limits met | 2 | 1 min | 187,380 | 6 of 6 |

**Proposed** substitutes the planner's release inputs. The presentation uses a fixed portfolio-wide drill with those proposals, up to two teams, two minutes to detection and the fewer-failures objective. Adjustments in the interactive incident view stay in that view.

## Understand the timeline

- **Fault scope** defaults to every active release. A dependency appears when at least two releases have an active, required path to the same target with less than 100% fallback. Multiple paths from a release count once. Choosing a target restricts the exercise to those releases. The path selects participants only. It cannot establish whether they would fail together.
- **Detection** is the shared interval before any team can begin. A team handles one uninterrupted rollback at a time. **Waiting** is the time spent in the queue after detection. **Rollback** takes one fifth of the recovery target, rounded to the nearest millionth of a minute with a minimum of one such unit. This is the same execution assumption used in Rollout replay. Teams can begin immediately upon detection or completion of prior work.
- **Failures** accrue at the release's assumed exposed traffic and conditional failure rate until its restoration. The release evaluator rounds each result up. The chart sums upper estimates. The table shows a range when overlap is uncertain. Shared traffic can appear in multiple releases, so the total cannot identify unique failures or customers.
- **Constraint** reports the earliest unavoidable cause under the selected assumptions. A release with no remaining allocation cannot meet its limit. If execution alone exceeds the limit, faster detection cannot fix it. If detection plus execution exceeds it, more teams cannot fix it. A queue constraint means an immediate start at detection would have fit. A numerical fit cannot establish evidence quality or authorize a release.
- **Deferred** releases stay outside the exercise. The planner caps teams at the number of participating releases and supports up to 12 active releases. A single release has no queue.

## How dispatch is optimized

List order takes the next release in input order whenever a team is free. A tie goes to the lower team number. One team per release removes all queue time and provides a lower bound on modeled failures for the chosen detection delay.

Optimized order assigns releases to teams and orders each team's queue. It first solves each possible one-team group by trying each release as its final job. Because all jobs are available at detection and failure rates are nonnegative, inserting idle time cannot improve either objective. A group's final completion time depends only on its members. The solver then partitions the selected releases among the available teams, skipping equivalent permutations of team labels.

**Fewer failures** minimizes the sum of upper estimates and then maximizes the number within limit. **More limits met** reverses those priorities. Neither objective minimizes time until the final restoration. The optimizer assumes interchangeable teams, independent execution times and constant failure rates. Compare the result with actual team capabilities and shared-resource constraints before using it in a rehearsal.
