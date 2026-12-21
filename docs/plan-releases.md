# Find a release budget from the terminal

Use the planning CLI to compare three ways to spend engineering time. For a direct status check of the inputs as supplied, use [check-releases](check-releases.md). Both commands run locally from the repository root with Node.js 24. No package installation, credentials or external services are required.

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

## Use an operational portfolio or planning session

In Release command choose **Export → Current inputs** for a portfolio or **Export → Save planning session** to keep both plans and their locks. Store the file outside version control. The operational CLI uses the current system time, even for a saved session. It rejects time overrides for operational data.

```sh
node tools/plan-releases.mjs ./aegis-planning.json --human
node tools/plan-releases.mjs ./aegis-planning.json --plan-b --days 12 --human
npm run --silent plan:releases -- ./portfolio.json --days 8
```

A portfolio starts with the **Meet more limits** strategy, eight days and no locks. A session starts with the working plan. Use `--plan-b` to select its saved comparison settings instead. Both plans start with the original scenarios. Locked releases keep their current configuration under every strategy. `--days` only changes the selected budget. To compare alternatives under identical goals, specify all three goal flags for both runs.

| Flag | Default |
| --- | --- |
| `--days` | Selected budget, from 0 to 72 whole engineer-days |
| `--minimum-eligible` | Eligibility count from **Prioritize review** at the selected budget |
| `--minimum-within` | Number within limit under the selected strategy at that budget |
| `--max-failures` | Upper estimate of modeled failed requests under the selected strategy at that budget |

Counts must be whole numbers from zero to the number of releases. The failure ceiling must be a non-negative safe integer. Use `--exercise` only for synthetic inputs. An optional `--as-of` requires a timezone. A file or stream must contain valid UTF-8 JSON with unique keys and at most 2,000,000 bytes. Formatted input must also fit the size limit. Each portfolio contains 1–12 distinct releases.

## Read the report

The default output is one JSON object. `--human` selects a text summary. Invalid input produces an error on standard error without partial results.

| Exit | Meaning |
| --- | --- |
| 0 | At least one of the three strategies meets every goal at or below the budget. |
| 1 | The first match requires more days or no match exists in the search. |
| 2 | The arguments or input could not be evaluated. |

- `strategies` reports each objective at the requested capacity. `eligible` counts releases eligible for owner review. `within` counts numerical limits met. `impact` sums upper estimates for separate fault scenarios. These estimates do not predict production results.
- `earliest` gives the first matching budget among the three strategies over all 73 capacities. Ties favor more eligible reviews, then more releases within limit, then fewer modeled failures. A lower budget can be preferable if a change of strategy worsens a secondary metric.
- `earliest.changes` lists one-based release positions, interventions and effort. `recover` means faster recovery, `isolate` means cohort isolation and `both` combines the two. `locked` uses the same one-based positions.
- `additionalDays` is zero for a match within budget. Both `earliest` and `additionalDays` are null when the search finds no match. The search covers the three strategies offered by the browser. Other allocations may exist.

The CLI omits service names, owners, evidence, raw errors and file paths. Aggregate counts, proposed changes and costs may still be sensitive. The result is advisory. Recheck evidence with the owners before releasing. No approvals, deployments or file changes occur.
