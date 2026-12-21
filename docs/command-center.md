# Run a release planning meeting

Open the [single-file exercise](../examples/command-center.html) after downloading it, or run `npm start` and visit [Release command](http://127.0.0.1:4173/). The portable exercise works offline with synthetic data. Use the local server for imports, access to verified decisions and handoff to [Release review](release-review.md).

## Decide where to spend eight engineer-days

1. Open **Overview**. Select Global Sign-in and trace its shared dependency. Select **Proposed** to see the change to its recovery target. A link on the map means the two releases reference the same upstream system. It does not establish how many requests overlap.
2. Open **Allocation** and select **Meet more limits**. At eight engineer-days the proposal brings all six releases within their individual failure limits. Only three have sufficient evidence for an owner review.
3. Select **Reduce failures** at the same capacity. The modeled total falls from 180,000 to 113,000. One release remains above its limit. Decide whether the additional reduction warrants that exception, then assign an owner to the outstanding work.
4. Lock a release that cannot change this week. A lock keeps its **current** plan and spends zero days on it. Check which releases pick up the freed capacity. Restore the original settings to reproduce the [sample briefing](../examples/portfolio-brief.pdf).
5. Open **Briefing** and choose **Print / Save PDF**. Record the proposed work separately from any approval. Each release still needs its own evidence and owner decision.

## Compare strategies and find a budget

Open **Compare plans**. A is the working plan. B starts with a different priority and independent locks. At eight days, **Prioritize review** makes five eligible while meeting all six limits, with 355,000 modeled failures. The exercise replays isolation evidence for Global Sign-in and Card payments under the existing fixture rules. An operational case needs evidence for the specific mode and release. A new recovery target never shortens a recorded rehearsal.

Set a minimum of five eligible, six within limit and a maximum of 180,000 modeled failures. The search checks three policies at each whole-day budget from zero to 72, keeping B’s locks fixed. It selects the smallest qualifying budget, then prefers more eligible releases, more within limit and fewer failures. It searches those 219 results only. A custom allocation outside these policies may have a different cost.

In the original exercise, **Preview in B** shows the 12-day match with 70,000 modeled failures. **Use plan B** switches the two plans. The former plan remains available in B. **Copy A to B** replaces the alternative without changing A.

**Export → Save planning session** saves both strategies with the full inputs. Open the file by itself using **Load portfolio**. A session always restores the whole portfolio so the locks stay attached to the correct releases. Eligibility can change when older inputs are rechecked. Search goals, timing controls and simulated renewals are temporary. The portable exercise only exports a proposed input bundle and has no file importer.

## Convene a decision meeting

**Present** creates a five-part snapshot from the working proposal. Use the left and right arrow keys or the navigation buttons. Each chapter opens the corresponding workspace. **Print slides** prints all five chapters. **Briefing** gives the owner-level summary. Both are unsigned. Reopen the presentation to refresh the snapshot.

The meeting uses a standard exercise for comparisons. [Evidence desk](evidence-desk.md) checks current support, [Incident room](incident-room.md) models a two-minute detection delay with up to two teams, and [Launch windows](launch-waves.md) offers up to four half-hour slots starting in 15 minutes. Custom controls in those workspaces stay separate from the meeting assumptions.

Press **Ctrl+K** or **Command+K** to find a view, release, build or owner. Select a match with the arrow keys and Enter. Press Escape to close the finder.

## Read the capacity chart

The planner evaluates the current plan and available interventions for each release. Options must fit the release’s capacity and improve its modeled impact or improve eligibility at the same rounded failure count. The planner can pick at most one option per release, including a combined intervention when available. Days are whole engineer-days and the shared budget is a ceiling. Unused days can remain.

The planner solves the multiple-choice knapsack problem independently at each budget from 0 to 72. **Meet more limits** maximizes the number within limit, then minimizes failures. **Reduce failures** reverses those priorities. **Prioritize review** maximizes the number eligible for owner review, then the number within limit, then minimizes failures. All three prefer less effort when results tie. An extra day can change which releases receive funding. The secondary metric can get worse as the primary metric improves.

The total adds the upper estimates for distinct fault scenarios. Use it to compare the same set of releases under different plans. It does not measure expected outages, correlated failures, unique users, money saved or observed production results. A deferred release does not count as within limit. Faster targets cannot update a rehearsal, renew evidence or establish isolation.

## Test the operating assumptions

Select **Current** and Global Sign-in. In **Stress test**, inspect the combinations of failure rate and recovery time. At the original rate the modeled rate is 8,000 failed requests per minute. The limit of 45,000 permits 5.625 minutes. Six minutes yields 48,000. Compare the selected cell with the original and check the supporting evidence before using those inputs in review.

In **Rollout replay**, play or scrub from ramp to restoration. By default, detection and rollback execution each take one fifth of the reviewed recovery time. The remainder is waiting time. These are exercise assumptions. The original 15-minute case therefore spends three minutes detecting, nine waiting and three executing. **Roll back at detection** removes the wait, leaving a 3,000-request overrun. **Test budget limit** shows how to fit the response into the available window. With three minutes of execution, rollback must start by 2.625 minutes after the fault. The replay never sends a deployment command.

## Bring a release to review

- In the full workspace, use **Load portfolio** to preview up to 12 release scenarios, a portfolio export or verified decisions from the local journal. Confirming replaces the in-memory portfolio, including allocation settings. The original records remain unchanged.
- Open the selected case in Release review. Check the preview and its scope before applying it. If the browser blocks the new tab, download the scenario and import it in Release review. Sign only after reviewing the evidence.
- **Export** saves current or proposed inputs as JSON for evaluation later. These files contain full inputs and evidence. They omit the locks, capacity setting and objective. The CSV is an unsigned comparison that includes release names and owners. Review files before sharing. See [data flow](data-flow.md#portfolio-and-release-handoff).
- For automation, use the [read-only release checker](check-releases.md). The [sample portfolio](../examples/fleet.json) has a fixed evaluation date for reproducible checks. The interactive synthetic demo creates dates relative to when it starts.
