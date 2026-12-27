# Prepare an owner review agenda

Open [Review planner](../index.html#reviews) and choose **Save agenda** for the selected candidate. The downloaded `aegis-review-agenda.html` opens offline, runs no scripts and prints on A4. The [example agenda](../examples/review-agenda.html) uses synthetic inputs. Review times in a saved file stay fixed.

## Decide what to fund

Compare the candidate with the working proposal under the same review window. **Within limit** counts active releases whose modeled failures fit their individual allocations. **Eligible** also requires sufficient evidence and valid inputs at the evaluation time. **Scheduled** counts reviews that fit the window and remain eligible through their slot.

Try the six-service exercise with three 30-minute slots and two reviewers available in parallel.

| Candidate | Reviews scheduled | Modeled failures |
| --- | ---: | ---: |
| 8 engineer-days, no portfolio ceiling | 5 | 355,000 |
| 8 engineer-days, ceiling of 180,000 | 3 | 180,000 |
| 10 engineer-days, same ceiling | 4 | 95,000 |
| 12 engineer-days, same ceiling | 5 | 70,000 |

With no portfolio ceiling, the planner can fit five reviews by changing Global Sign-in to isolation and removing the faster recovery work for Catalog search. The service limits still hold, but the upper estimates across separate fault scenarios add up to 175,000 more failures than the working proposal. Choose **Use working total** to protect the original total, then compare the higher budgets.

## Run the meeting

1. Confirm the evaluation timestamp, review window and selected work. Engineer-days measure effort. Check separately that teams have time to complete it before review.
2. Match R01, R02 and subsequent references to the original portfolio order. Each slot lists reviews that can run together. A review can move between slots even if its proposed intervention stays the same.
3. Check the time remaining from each slot’s close to the next required check. Durations round down to whole minutes. A positive gap below one minute displays as **<1 min**. Recalculate if any evidence, time, dependency or owner changes.
4. Check the owner actions for releases outside the window. A hold can have multiple causes. Open the full release before making a decision. The agenda is unsigned, sends no invitations and cannot authorize a launch.

## Share deliberately

By default, the agenda omits service names, builds, environments and owners. Opting in adds these four fields for the next agenda download. The separate **Calendar (.ics)** option includes only scheduled reviews and can add service names and builds. Neither export contains raw observations, source references or dependency names.

The anonymous agenda still includes timing, interventions, aggregate and per-release counts, allocations and review status. Treat those details as potentially sensitive. See [Launch windows](launch-waves.md) for cutoff and conflict rules and [the search method](window-search.md) for how effort and review capacity interact.
