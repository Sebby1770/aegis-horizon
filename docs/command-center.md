# Run a release planning meeting

Open the [single-file exercise](../examples/command-center.html) after downloading it, or run `npm start` and visit [Release command](http://127.0.0.1:4173/). The portable exercise works offline with synthetic data. Use the local server for imports, access to verified decisions and handoff to [Release review](release-review.md).

## Decide where to spend eight engineer-days

1. Open **Overview**. Select Global Sign-in and trace its shared dependency. Select **Proposed** to see the change to its recovery target. A link on the map means the two releases reference the same upstream system. It does not establish how many requests overlap.
2. Open **Allocation** and select **Meet more limits**. At eight engineer-days the proposal brings all six releases within their individual failure limits. Only three have sufficient evidence for an owner review.
3. Select **Reduce failures** at the same capacity. The modeled total falls from 180,000 to 113,000. One release remains above its limit. Decide whether the additional reduction warrants that exception, then assign an owner to the outstanding work.
4. Lock a release that cannot change this week. A lock keeps its **current** plan and spends zero days on it. Check which releases pick up the freed capacity. Restore the original settings to reproduce the [sample briefing](../examples/portfolio-brief.pdf).
5. Open **Briefing** and choose **Print / Save PDF**. Record the proposed work separately from any approval. Each release still needs its own evidence and owner decision.

## Read the capacity chart

The planner evaluates the current plan and available interventions for each release. Options must improve its modeled impact and fit its individual capacity. The planner can pick at most one option per release, including a combined intervention when available. Days are whole engineer-days and the shared budget is a ceiling. Unused days can remain.

The planner solves the multiple-choice knapsack problem independently at each budget from 0 to 72. **Meet more limits** maximizes the number within limit, then minimizes failures. **Reduce failures** reverses those priorities. Both prefer less effort when results tie. An extra day can change which releases receive funding. The secondary metric can get worse as the primary metric improves.

The total adds the upper estimates for distinct fault scenarios. Use it to compare the same set of releases under different plans. It does not measure expected outages, correlated failures, unique users, money saved or observed production results. A deferred release does not count as within limit. Faster targets cannot update a rehearsal, renew evidence or establish isolation.

## Test the operating assumptions

Select **Current** and Global Sign-in. In **Stress test**, inspect the combinations of failure rate and recovery time. At the original rate the modeled rate is 8,000 failed requests per minute. The limit of 45,000 permits 5.625 minutes. Six minutes yields 48,000. Compare the selected cell with the original and check the supporting evidence before using those inputs in review.

In **Rollout replay**, play or scrub from ramp to restoration. By default, detection and rollback execution each take one fifth of the reviewed recovery time. The remainder is waiting time. These are exercise assumptions. The original 15-minute case therefore spends three minutes detecting, nine waiting and three executing. **Roll back at detection** removes the wait, leaving a 3,000-request overrun. **Test budget limit** shows how to fit the response into the available window. With three minutes of execution, rollback must start by 2.625 minutes after the fault. The replay never sends a deployment command.

## Bring a release to review

- In the full workspace, use **Load portfolio** to preview up to 12 release scenarios, a portfolio export or verified decisions from the local journal. Confirming replaces the in-memory portfolio, including allocation settings. The original records remain unchanged.
- Open the selected case in Release review. Check the preview and its scope before applying it. If the browser blocks the new tab, download the scenario and import it in Release review. Sign only after reviewing the evidence.
- **Export** saves current or proposed inputs as JSON for evaluation later. These files contain full inputs and evidence. They omit the locks, capacity setting and objective. The CSV is an unsigned comparison that includes release names and owners. Review files before sharing. See [data flow](data-flow.md#portfolio-and-release-handoff).
- For automation, use the [read-only release checker](check-releases.md). The [sample portfolio](../examples/fleet.json) has a fixed evaluation date for reproducible checks. The interactive synthetic demo creates dates relative to when it starts.
