# Replan for a traffic surge

[Stress planner](../index.html#reserve) asks how much engineering time the portfolio needs to keep its targets under higher traffic and slower recovery. It starts from the working proposal’s eligibility, coverage and failure total. The same search is available in the [offline exercise](../examples/command-center.html#reserve).

## Reproduce the decision

Open a fresh six-service exercise. Leave the defaults at 20% more traffic and 10% longer recovery. The goal is at least three eligible releases before stress, all six within their numerical limits under stress and at most 180,000 modeled failures under stress.

| Plan | Engineer-days used | Eligible before stress | Within limit under stress | Stressed failures |
| --- | ---: | ---: | ---: | ---: |
| Working proposal | 8 | 3 | 5 | 237,600 |
| Closest fit within capacity | 8 | 4 | 5 | 155,760 |
| First to meet both minimums | 10 | 4 | 6 | 204,600 |
| First to meet all three goals | 12 | 5 | 6 | 92,400 |

1. Look at **Changes by release**. Global Sign-in now models 52,800 failures against a 45,000 limit in the working plan. Isolating its rollout cohort brings that estimate down to 19,800.
2. Choose **Up to 8 days**. Reallocating effort preserves the failure ceiling, but Card payments exceeds its limit. The panel reports the shortfall.
3. Change **Max. stressed failures** to `205000`. Ten days now suffice. With this ceiling, changing Global Sign-in alone covers the gap in the working plan.
4. Choose **Reset targets**. The twelve-day mix replaces faster recovery with isolation for Global Sign-in and Catalog search. Card payments retains its planned isolation.
5. Select **Preview in B**. The original proposal stays in A. In B the selected actions model 70,000 failures before stress and 92,400 during the test. Choose **Use plan B** only if you want to replace the working proposal.

To start from a measured threshold, open [Stress sweep](stress-sweep.md), choose **All active releases**, select a stress point and choose **Plan for this stress point**. This transfers both percentage increases. The planner applies each increase to every active release, including releases that already exceed a limit.

## Read the plot and report

- Each dot is an attainable combination of effort and stressed failures. The search retains one allocation for each efficient outcome across effort, eligibility, coverage and upper failure count. An outcome is efficient when no other allocation improves at least one of those four measures without worsening another.
- The diamond locates the working proposal at the effort it uses. The vertical guide marks available days. The dashed horizontal line is the failure ceiling. Green dots meet all three targets, even if they need more days than are available.
- Select a point or choose a row from the trade-off list. Different combinations can share coordinates. The list distinguishes them by coverage and eligibility.
- **Minimum cost** selects the cheapest match, favoring more eligible releases, then higher coverage, then fewer failures. If none exists, **Closest fit** minimizes the eligibility shortfall, then the coverage shortfall, then failures. **Up to** applies the same rules within working capacity. The solver respects release locks and team capacities.
- **Save report** downloads an unsigned JSON comparison using one-based release numbers and action codes. Increases use basis points, so 2,000 means 20%. The report includes the selected mix’s target status and the minimum matching cost. A null minimum means no available mix meets all goals. Review numerical results and proposed changes before sharing.

The planner varies traffic and recovery time in steps of 0.01 percentage points, up to 300% or the input limit of the most constrained release. It sums upper estimates for separate conditional faults. The totals are neither a prediction of simultaneous failures nor a count of unique users. Eligibility is evaluated for each proposed action **before** applying stress. No observation is renewed, and stress results cannot authorize a release. Deferred releases contribute to neither count.
