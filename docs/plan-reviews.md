# Plan owner reviews from the terminal

Use `node tools/plan-reviews.mjs` to answer two questions. How many reviews can fit in the available time and budget? What would it cost to reach a specific target? The command uses the same [allocation search](window-search.md) and [scheduling rules](launch-waves.md) as [Review planner](../index.html#reviews). It runs locally with Node.js 24 and requires no package installation.

## Price a fifth review

Run this example from the repository root. The synthetic portfolio uses a fixed clock so that its observations remain reproducible.

```sh
node tools/plan-reviews.mjs examples/fleet.json \
  --exercise --as-of 2026-12-17T00:00:00.000Z \
  --days 8 --minimum-reviews 5 --max-failures 180000 --human
```

The command exits **1**. Three owner reviews fit. The remaining releases still count toward the failure ceiling. With at most two reviews per half-hour slot, the fifth review costs four more engineer-days.

| Failure ceiling | Available days | Scheduled reviews | Used days | Modeled failures | Exit |
| --- | ---: | ---: | ---: | ---: | ---: |
| 180,000 | 8 | 3 | 8 | 180,000 | 1 |
| 180,000 | 10 | 4 | 10 | 95,000 | 1 |
| 180,000 | 12 | 5 | 12 | 70,000 | 0 |
| None | 8 | 5 | 8 | 355,000 | 0 |

Try `--days 12` with the original ceiling. Then change back to eight days and replace `--max-failures 180000` with `--no-ceiling`. Isolating the cohorts for releases 1 and 3 funds five reviews in eight days, at the cost of 175,000 more modeled failures than the reference plan.

Now add `--slots 2`. The window can accommodate at most four reviews, regardless of funding. The summary identifies the cost of reaching five with one additional slot.

These are conditional estimates across separate fault scenarios. A review slot reserves no people, changes no evidence and grants no release approval. The search assumes that the chosen interventions are in place by review time. An engineer-day measures effort and does not set a finish date.

## Use a portfolio or a saved session

```sh
node tools/plan-reviews.mjs ./portfolio.json --minimum-reviews 3
npm run --silent plan:reviews -- ./aegis-planning.json --plan-b --human
```

Pass a portfolio or planning session as a file or use `-` for standard input. The input must be valid UTF-8 JSON with unique keys and at most 2,000,000 bytes. The formatted portfolio must also fit the limit. A portfolio contains 1–12 distinct releases.

- A plain portfolio starts with the eight-day **Meet more limits** reference plan and no locks.
- A planning session starts with plan A. Use `--plan-b` to select B. The search respects the selected plan’s locks and starts with the original inputs. A locked release keeps its current configuration.
- A version 4 session supplies its saved review window, budget and limits. Explicit flags override individual settings. Older sessions use the selected plan’s budget and the default window. Review constraints and stress targets are independent. Use [plan-releases](plan-releases.md) for a stress test.
- The reference plan keeps its original allocation when the search budget changes. Both schedules are recomputed at the same time. Use `--exercise` only with synthetic data. Optional `--as-of` requires `--exercise` and an ISO timestamp with a timezone. Operational evaluations always use the current clock.

| Option | Range and default unless restored |
| --- | --- |
| `--days N` | 0–72 whole engineer-days, starting at the reference plan’s capacity |
| `--minimum-reviews N` | 1 through the portfolio size. Defaults to 1. This controls the exit code while the search maximizes scheduled reviews. |
| `--delay N` | 0–1,440 minutes, default 15. Round up to a UTC minute before adding this delay. |
| `--minutes N` | 5–120 minutes per slot, default 30 |
| `--slots N` | 1–12 consecutive slots, default 3 |
| `--parallel N` | 1–4 simultaneous reviews, default 2. Shared owners, services and active paths can reduce this number. |
| `--require-limits` | Default. Every active release must meet its numerical failure limit, including releases outside the schedule. |
| `--allow-over-limit` | Allow unscheduled releases to exceed their individual limits. Scheduled releases must still satisfy all eligibility checks. |
| `--max-failures N` | Nonnegative safe integer. Sets a separate portfolio ceiling on the sum of upper failure estimates. |
| `--no-ceiling` | Default. Remove a saved portfolio ceiling and keep the individual limit setting. |

Do not combine opposite switches or repeat a flag. Deferred releases count toward portfolio size but can never fill a review slot. An entirely deferred portfolio exits 1.

## Read the result in automation

By default the command writes one JSON object to standard output. Use `--human` for a text summary. Exit **0** means an affordable schedule meets the specified review target. Exit **1** means a valid search falls short. Exit **2** means an argument or input error, or that the schedule failed the consistency check. Errors go to standard error without a partial result.

- `baseline` describes the reference plan. `baseline.issues` lists any search constraints it violates. The reference remains visible even when it exceeds the requested budget or ceiling.
- `best` describes the highest affordable review count. Ties favor less engineering effort, then fewer modeled failures and fewer slots. `best.scheduled` counts reviews that actually fit, while `best.eligible` counts releases passing their checks at evaluation. A null `best` means no allocation meets the non-scheduling constraints within budget.
- `best.windows` lists UTC slot boundaries and one-based release positions. `best.changes` gives the interventions relative to the input releases. `best.excluded` separates holds, deferrals, expiry and slot capacity. Owners must recheck each case before proceeding.
- `best.latestStart` gives the latest start in the next 1,440 minutes that preserves the same scheduled count with the same interventions. Reviews may change slots or swap places with other eligible releases. It is null when no reviews fit.
- `minimumDays` prices the requested number of reviews. `additionalDays` gives the shortfall. Both are null when extra funding alone cannot meet the target. `maximumReviews` ignores the spending cap, while retaining the window, locks, individual capacities and failure rules.
- `daysByReviews[n]` is the minimum effort for at least **n** reviews, including zero. The first element of `reviewsBySlots` gives the best affordable count in one slot, the second in two slots and so on. Null entries indicate infeasible constraints. `oneMoreSlot` checks the next larger window and is null at twelve slots.
- `blocked` lists releases without any within-limit option under the selected locks. `floorImpact` is the lowest modeled total before imposing the budget, review target and aggregate ceiling. It is null when individual limits are required and cannot be met.

The report omits input names, builds, owners, file paths, raw observations and free-text reasons. Even anonymous timings, costs and release positions may be sensitive. The command never writes files, sends invitations or contacts external services.
