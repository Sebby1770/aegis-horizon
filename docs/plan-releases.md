# Find a release budget from the terminal

Use the planning CLI to compare three preset strategies or find the least expensive combination of release actions that meets your goals. For a direct status check of the inputs as supplied, use [check-releases](check-releases.md). Both commands run locally from the repository root with Node.js 24. No package installation, credentials or external services are required.

## Reproduce the six-service exercise

The included portfolio has a fixed observation date. This example evaluates it at that time.

```sh
node tools/plan-releases.mjs examples/fleet.json \
  --exercise --as-of 2026-12-17T00:00:00.000Z \
  --days 8 --minimum-eligible 5 --minimum-within 6 --max-failures 180000 --human
```

| Strategy at eight engineer-days | Eligible for owner review | Within limit | Modeled failed requests |
| --- | ---: | ---: | ---: |
| Meet more limits | 3 | 6 | 180,000 |
| Reduce failures | 3 | 5 | 113,000 |
| Prioritize review | 5 | 6 | 355,000 |

The command returns **exit 1**. The first budget that meets all three goals is **12 engineer-days**. Isolating the cohorts for releases 1, 3 and 5 costs four days each. That plan makes five releases eligible for owner review, brings all six within their numerical limits and models 70,000 failed requests. Repeat the command with `--days 12` and the same goals for **exit 0**.

Advancing the clock alone ages the original evidence. To run the exercise at a different time, create a new synthetic portfolio at the desired instant and pass it through standard input.

```sh
node --input-type=module -e '
  import { createFleet, fleetFile } from "./src/fleet-model.js"
  console.log(JSON.stringify(fleetFile(createFleet("2026-12-21T08:00:00.000Z"))))
' | node tools/plan-releases.mjs - --exercise --as-of 2026-12-21T08:00:00.000Z --days 8 --human
```

## Find a mix the presets miss

```sh
node tools/plan-releases.mjs examples/fleet.json \
  --exercise --as-of 2026-12-17T00:00:00.000Z \
  --days 8 --minimum-eligible 4 --minimum-within 5 --max-failures 118000 --exact --human
```

The exact search covers 576 feasible combinations in the exercise. It finds an eight-day allocation that isolates releases 1 and 5, with four eligible, five within limit and 118,000 modeled failures. Without `--exact` the first matching preset needs ten days. For a case no preset can reach, change the minimum within limit to six and the maximum failures to 45,000. The exact match needs eighteen days.

The planner builds an allocation one release at a time. For a given cost, number within limit and number eligible, only the lowest failure total can improve a later combination. The planner keeps one set of actions per such result. A final pass discards outcomes that another allocation meets or beats on all four metrics at once. This is exact for the offered actions and independent, additive fault estimates. It assumes the stated intervention costs and does not model joint outages or a team's ability to deliver the work.

## Replan for traffic growth and longer recovery

```sh
node tools/plan-releases.mjs examples/fleet.json \
  --exercise --as-of 2026-12-17T00:00:00.000Z \
  --traffic-bps 2000 --recovery-bps 1000 --human
```

A basis point here is 0.01 percentage points of relative growth. This tests a 20% increase in requests per minute and a 10% increase in recovery time. Use whole values from 0 through 30000. A single flag leaves the other increase at zero. Either flag activates exact search. The command rejects stress outside the shared model range and portfolios without active releases.

Stress mode takes its three default targets from the selected plan before stress. The six-service exercise therefore requires three releases eligible for review, six within limit and at most 180,000 failures. Eligibility always uses baseline evidence. The solver tests coverage and upper failure estimates under stress after applying each individual action. The preset comparison retains each preset’s original choices at every budget and evaluates them under the same stress.

The working proposal has 237,600 stressed failures and five within limit. Meeting both minimums requires ten engineer-days. Keeping the 180,000 ceiling takes twelve days. The example exits 1 with a four-day shortfall. Add `--max-failures 205000` for the ten-day alternative. The output includes `stress.baseline`, `stress.working`, `stress.firstCoverageDays` and, for a match, `earliest.base`. These distinguish the base and stressed measurements of the same actions.

### Replay the stress point and targets saved in Compare plans

```sh
node tools/plan-releases.mjs examples/stress-session.json \
  --exercise --as-of 2026-12-26T00:00:00.000Z --saved-stress --plan-b --human
```

This example uses the same synthetic plan as the [decision report](../examples/decision-report.html). Plan B uses twelve engineer-days, with 70,000 baseline and 92,400 stressed failures. The command exits 0. Drop `--plan-b` to evaluate the original eight-day budget under identical targets.

Use `--saved-stress` with a version 3 or 4 session containing a stress test to reuse the saved point and targets. Each explicit goal flag overrides its saved value. To choose a different stress point, replace `--saved-stress` with one or both basis point flags. The ordinary command without stress options retains its existing unstressed behavior even when the session includes a stress test. The browser checks eligibility at the time of loading, so historical exercises should be replayed with the CLI at their original time. No historical override is available for operational inputs.

## Use an operational portfolio or planning session

In Release command choose **Export → Current inputs** for a portfolio or **Export → Save planning session** to keep both plans and their locks. Store the file outside version control. The operational CLI uses the current system time, even for a saved session. It rejects time overrides for operational data.

```sh
node tools/plan-releases.mjs ./aegis-planning.json --human
node tools/plan-releases.mjs ./aegis-planning.json --plan-b --days 12 --human
npm run --silent plan:releases -- ./portfolio.json --days 8
```

A portfolio starts with the **Meet more limits** strategy, eight days and no locks. A session starts with the working plan. Use `--plan-b` to select its saved comparison settings instead. Both plans start with the original scenarios. Locked releases keep their current configuration under every strategy. `--days` only changes the selected budget. To compare alternatives under identical goals, specify all three goal flags for both runs.

| Flag | Default without a stress test |
| --- | --- |
| `--days` | Selected budget, from 0 to 72 whole engineer-days |
| `--minimum-eligible` | Eligibility count from **Prioritize review** at the selected budget |
| `--minimum-within` | Number within limit for the selected preset at that budget or for the saved custom allocation |
| `--max-failures` | Upper estimate under the selected preset at that budget or for the saved custom allocation |

For a saved session with custom actions, changing `--days` leaves that allocation’s original failure and coverage targets intact. The eligibility target still comes from **Prioritize review** at the requested budget. The report includes the saved allocation’s capacity and actual spend in `savedAllocation`. Use `--exact` to consider custom mixes in an unstressed search, even if the session contains a custom plan. Stress searches always include these mixes.

Counts must be whole numbers from zero to the number of releases. The failure ceiling must be a non-negative safe integer. Use `--exercise` only for synthetic inputs. An optional `--as-of` requires a timezone. A file or stream must contain valid UTF-8 JSON with unique keys and at most 2,000,000 bytes. Formatted input must also fit the size limit. Each portfolio contains 1–12 distinct releases.

## Read the report

The default output is one JSON object. `--human` selects a text summary. Invalid input produces an error on standard error without partial results.

| Exit | Meaning |
| --- | --- |
| 0 | A match in the selected search meets all goals at or below budget. |
| 1 | The first match requires more days or no match exists in the search. |
| 2 | The arguments or input could not be evaluated. |

- `strategies` reports each objective at the requested capacity. `eligible` counts releases eligible for owner review. `within` counts numerical limits met. `impact` sums upper estimates for separate fault scenarios. These estimates do not predict production results.
- `earliest` gives the first matching budget over the selected search. The default compares three preset strategies over all 73 capacities. Ties favor more eligible reviews, then more releases within limit, then fewer modeled failures. A lower budget can be preferable if a change of strategy worsens a secondary metric.
- `earliest.changes` lists one-based release positions, interventions and effort. `recover` means faster recovery, `isolate` means cohort isolation and `both` combines the two. `locked` uses the same one-based positions.
- `additionalDays` is zero for a match within budget. Both `earliest` and `additionalDays` are null when the search finds no match. The preset search alone can miss other allocations.
- With `--exact`, `combinations` counts legal action mixes, `frontierSize` counts distinct efficient outcomes and `firstPresetDays` gives the first matching preset budget or null. The CLI labels the exact witness `custom` even when a preset has the same outcome.

The CLI omits service names, owners, evidence, raw errors and file paths. Aggregate counts, proposed changes and costs may still be sensitive. The result is advisory. Recheck evidence with the owners before releasing. No approvals, deployments or file changes occur.
