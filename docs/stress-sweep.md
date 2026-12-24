# Stress the portfolio

Open **Stress sweep** in the [command center](../index.html#sweep) or [offline exercise](../examples/command-center.html#sweep). The map answers a planning question. If traffic rises and recovery slows, which release exceeds its numerical limit first?

## Locate the first breach

1. Start with **All active releases** and the default eight-day proposal. The lower-left cell has no increase on either axis. Current inputs put four of the six releases within their numerical limits. **Proposed** puts all six within limit, even though only three are eligible for owner review.
2. Choose **Proposed**, then **Test last fit**. With unchanged recovery times, traffic can rise by 12.50% before any additional release exceeds its allocation. Global Sign-in reaches exactly 45,000 modeled failures.
3. Choose **Test next breach**. At 12.51% more traffic, Global Sign-in reaches 45,004 failures. The portfolio upper total reaches 202,520. The map adds an exact traffic column for this comparison.
4. Choose **Review** on that row. The handoff uses 112,510 requests per minute and the proposed five-minute recovery target. The original 15-minute rehearsal is still in the record. The portable exercise offers a scenario download for a separate review.
5. Choose **Reset sweep** and move one cell right and one up. A 10% increase on both axes puts three current releases and five proposed releases within limit. Switch plans without losing the selected shock. Select a shared upstream to compare just its callers.

Use arrow keys on the map to change either axis. Home and End move to the edges of the selected row. The threshold buttons examine the next release to cross as traffic increases at the selected recovery duration. A selected cell between the ordinary ticks adds a temporary column.

## Read the assumptions

- Columns increase the request rate. Rows increase recovery time by the indicated percentage, relative to each release's own duration under each plan. The historical rolling window, failure rate, exposure and policy allocation stay fixed. Each of the two changed inputs rounds to six decimal places before evaluating failures.
- All active releases excludes deferrals. A shared upstream group includes releases with an active, required dependency on that exact target in the current plan and less than 100% fallback. Each release counts once. Membership is fixed across both plans so a change of mode cannot remove a case from the comparison.
- The selected increase applies to every release in the group. A common shock is a conditional exercise. It provides no probability, correlation or evidence that an upstream will cause a joint outage. Request counts may overlap across releases.
- The map counts positive allocations where the **upper** failure estimate fits the limit. Stripes mark cells where unknown cohort overlap could change the result. A numerically fitting scenario may still require evidence or policy review.
- Each axis uses up to seven samples. The common range stops at the selected maximum or the first evaluator input limit for either plan. Threshold search checks traffic growth in increments of 0.01 percentage points using whole-request rounding. A release that fits the entire range may still breach beyond it.

## Share results

**Export sweep JSON** saves both plans' numerical ranges, base grid samples, the selected shock, the evaluation time, portfolio row numbers and first breach for each release at the selected recovery increase. Increases are basis points, so 1251 means 12.51%. A zero threshold means a release already misses at the base traffic level. A null threshold means there is no breach inside the tested range.

The unsigned report omits service, build, dependency, owner and evidence identifiers. It still contains numerical budgets and estimates. Review these before sharing. A handoff to Release review includes the full scenario with evidence.
