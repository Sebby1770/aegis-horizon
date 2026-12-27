# Run a release planning meeting

Download and open the [single-file exercise](../examples/command-center.html) for an offline meeting with synthetic data. For the full Aegis Horizon 8.0 workspace, run `npm start` and visit [Release command](http://127.0.0.1:4173/). Both start with the same six releases. Only the full workspace can edit or import a portfolio, load canary telemetry and open [Release review](release-review.md).

## Bring your own inputs

- **Edit portfolio → New operational portfolio** opens a blank draft. Enter release details, a completed traffic window, policy and sources. Add dependency paths where relevant. New releases start without observations. **Review changes** shows the impact before **Apply portfolio** replaces the working inputs. See the [editor guide](portfolio-editor.md) for edits that invalidate evidence.
- **Load portfolio** previews scenario or portfolio JSON files, or copies inputs from **Verified decisions** in the local journal. Keep 1–12 distinct releases together. Synthetic and operational data must stay separate. Import a signed file through Release review first.
- Export a session before switching portfolios. Applying a draft or loading fresh inputs resets allocation settings, both plans’ locks and any canary trace. Discarding a draft leaves the working portfolio intact. Signed records never change.

## Plan engineering work and owner reviews together

[Review planner](window-search.md) searches over interventions, eligible releases and feasible slot groups. Choose **Use working total** to constrain the portfolio estimate, then pick a cell in the budget chart. Review timing and budgets are independent. Allow teams time to complete the proposed work before reviews start. In Launch windows, **Plan work for this window** transfers the start delay, length, slot count and parallel capacity into the search.

Choose **Preview in B** to compare actual scheduled counts and eligibility. Apply the candidate only after checking its effects on each release. **Save planning session** retains changed review constraints with A and B. If you also set a stress test, the comparison shows both results separately. Scheduling uses the base inputs. A session restores relative timing and rechecks the evidence at the new evaluation time.

**Present** in Review planner opens a dedicated four-part meeting for the candidate, with costs, tradeoffs, UTC schedule and follow-up. Use **Save agenda** or **Calendar (.ics)** for a tentative handoff. Identifiers are omitted by default. See the [export guide](review-agenda.md).

## Decide where to spend eight engineer-days

1. In **Overview**, select Global Sign-in and follow its shared dependency. A link indicates a common upstream. It cannot establish how many requests overlap. Switch to **Proposed** to see the recovery target.
2. In **Allocation**, choose **Meet more limits**. At eight days, all six releases fit their numerical limits. Three are eligible for owner review.
3. Choose **Reduce failures** at the same capacity. Modeled failures fall from 180,000 to 113,000. One release exceeds its limit. Decide whether to pursue that reduction and who owns the remaining work.
4. Lock a release to preserve its current inputs at zero cost. Watch the preset redistribute effort. To direct the work yourself, change an intervention in the table. A **Custom allocation** keeps your choices when you raise capacity. Free up days before lowering capacity below the committed effort.
5. Clear the locks and return to **Meet more limits** to reproduce the [sample briefing](../examples/portfolio-brief.pdf).

## Compare strategies and find a budget

Open **Compare plans**. A is the working proposal. B has independent locks, priority and budget. At eight days, **Prioritize review** makes five eligible and brings all six within limit, with 355,000 modeled failures. The exercise replays synthetic isolation evidence. Operational cases require their own scoped proof.

Try these two searches with the original exercise and no locks.

- Choose **Find a missed option** at eight days. The suggested goals reveal a custom mix that isolates Global Sign-in and Catalog search. Four releases are eligible, five fit their limits and modeled failures total 118,000. No preset meets all three goals at this budget.
- Set **Minimum eligible** to 5, **Minimum within limit** to 6 and **Maximum modeled failures** to 180000. The first match costs 12 days and models 70,000 failures. Select **Preview in B** or choose a bar to inspect another budget. The bars show each improvement in failures while holding both minimums.

The search covers all feasible combinations of the offered interventions under B’s locks and individual team capacities. It can find a budget above B’s current setting. Among the least costly matches, it favors more eligible releases, then more within limit, then fewer failures. **Use plan B** swaps A and B. **Copy A to B** replaces the alternative.

## Read the capacity chart

The three presets optimize independently at each whole-day budget up to 72. Each release keeps its current plan or receives one intervention, which can combine isolation and faster recovery. The shared budget is a ceiling. Unused days can remain.

**Meet more limits** maximizes the number within limit, then minimizes failures. **Reduce failures** reverses those priorities. **Prioritize review** maximizes eligibility, then coverage, then minimizes failures. All three prefer less effort when results tie. Extra capacity can change who receives funding and worsen a secondary metric.

Compare totals for the same releases. They sum upper estimates for separate fault scenarios that can overlap. They cannot predict outage frequency, unique users or production savings. Deferrals do not count as within limit. Faster recovery targets never shorten a recorded rehearsal.

## Follow a limit into the stress planner

In **Overview**, each bar in the proposal stress test represents a release. The dashed line marks its numerical limit. The test uses the proposal even when the map shows current releases. It adds 20% traffic and 10% recovery time, reducing the increases where needed to stay inside the evaluator’s domain. Select a bar to open **Headroom** on that release. The chart compares upper estimates for the current and proposed release. The detail card beside the chart retains the unstressed values and decision.

Set recovery time to **As planned**, then choose **Last fit** and **First breach**. The Global Sign-in proposal moves from 45,000 failures to 45,004 with 0.01 percentage points of extra traffic. Choose **Plan for all releases** to apply that point across the portfolio. A filtered group in Stress sweep has no handoff because it covers only part of the portfolio.

The [stress planner](reserve.md) tests the working proposal’s original targets. Choose **Preview in B** to transfer the candidate, test and goals to Compare plans. The cards show unstressed totals. The next row shows both stressed totals. The budget finder and per-release table now use the stressed figures for limits and failures. Eligibility always describes the plan before stress. **Clear test** keeps the two plans and switches the search back to the unstressed model.

## Test the operating assumptions

| Question | Exercise |
| --- | --- |
| How much headroom does the proposal have? | Open [Stress sweep](stress-sweep.md) for all active releases with the original eight-day proposal. At unchanged recovery times, select **Proposed → Test last fit**. Traffic can grow 12.50%. **Test next breach** takes Global Sign-in to 45,004 failures against 45,000 allowed. Select a shared upstream to test only its callers. |
| How much of the cohort can we expose? | In [Rollout stages](rollout-stages.md), compare shared and isolated cohorts for the selected service. Try a budget reserve and take the first breach to Release review. |
| How long can recovery take? | Select **Current** and Global Sign-in in **Stress test**. At 8,000 failed requests per minute, the limit allows 5.625 minutes. Six minutes yields 48,000. |
| Could an earlier rollback fit? | In **Rollout replay**, the 15-minute exercise spends three minutes detecting, nine waiting and three executing. **Roll back at detection** removes the wait but leaves a 3,000-request overrun. **Test budget limit** shows the latest start at 2.625 minutes. |
| When should operators stop a canary? | In [Canary monitor](canary.md), select **Regression → First stop**. At minute 10, the failure rate exceeds the control by 2.03 percentage points. The default rule has now triggered for two consecutive minutes. Operational cases start empty and require a matching local trace. |

The exercises never deploy, roll back or grant approval. Canary counts come from paired samples and remain separate from modeled failure estimates and evidence.

## Convene a decision meeting

**Export → Save decision report** creates a [standalone briefing](portfolio-report.md) with no scripts. Service, build, environment and owner fields are opt-in. The report includes both plans under the comparison stress point or a labeled default if none is set. The portable exercise offers an anonymous **Report** button.

In other views, **Present** takes a five-part snapshot of the working proposal. Use the arrow keys to navigate. **Print slides** prints all five chapters. Reopen the presentation to refresh it. **Briefing → Print / Save PDF** gives an owner-level summary. Both are unsigned.

The meeting checks current support in [Evidence desk](evidence-desk.md), assumes a two-minute detection delay and up to two teams in [Incident room](incident-room.md), and uses up to four half-hour slots starting in 15 minutes in [Launch windows](launch-waves.md). Custom settings in those workspaces stay separate from the meeting assumptions.

On smaller screens, swipe the view list or choose **Views** to search. Press **Ctrl+K** or **Command+K** to find a view, release, build or owner. Use the arrow keys and Enter to select a match.

## Bring a release to review

Open the selected case in Release review, confirm its scope and check the evidence before signing. If the new tab is blocked, download the scenario and import it there. The portable exercise provides the download only.

In the full workspace, **Export → Save planning session** preserves both plans with locks and custom interventions. With a stress comparison active, it also saves the point and valid targets. Correct any invalid targets before exporting. Open the session on its own with **Load portfolio**. Eligibility is checked again. **Current inputs** and **Proposed inputs** save complete scenarios without allocation settings. Check [what each file contains](data-flow.md#portfolio-and-release-handoff) before sharing.

For automation, see the [planning CLI](plan-releases.md) and [release checker](check-releases.md). The [sample portfolio](../examples/fleet.json) uses a fixed evaluation date. The interactive demo creates dates when it starts.
