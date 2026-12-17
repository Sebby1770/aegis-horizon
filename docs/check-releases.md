# Check release readiness from a terminal

Use a local scenario or portfolio export to see which releases need attention before an owner review. This read-only tool runs the same evaluator as the browser. It makes no network requests, writes no project files and needs no credentials. Run it from the repository root with Node.js 24. No npm install is required.

## Try the six-service exercise

```sh
node tools/check-releases.mjs examples/fleet.json --exercise --as-of 2026-12-17T00:00:00.000Z --human
```

Expect **exit 1**. Three releases are eligible for owner review and three are on hold. Release 1 projects 120,000 failed requests against a 45,000 limit. Release 6 fits its numerical limit, but its rehearsal evidence has expired.

For a passing example, pipe only the second synthetic release to standard input. The tool accepts a single complete scenario as well as a portfolio. The default output is JSON.

```sh
node -p 'JSON.stringify(require("./examples/fleet.json").scenarios[1])' | node tools/check-releases.mjs - --exercise --as-of 2026-12-17T00:00:00.000Z
```

Expect **exit 0**. This release models 18,000 failures against a 24,000 limit with current exercise evidence. Omit `--as-of` to see how eligibility changes as exercise evidence ages.

## Check an operational export

Use **Export scenario JSON** in Release review or **Export → Current inputs** in Release command. Save the file outside version control. Run either command below with your local path.

```sh
node tools/check-releases.mjs ./release.json
npm run --silent check:releases -- ./release.json --human
```

The operational check always uses the current system time. Use a machine with an accurate clock. `--exercise` explicitly selects synthetic inputs and permits `--as-of` with a timezone. A portfolio cannot mix synthetic and operational releases or observations.

The input must be valid UTF-8 JSON with unique keys, up to 2,000,000 bytes. The shared validator also enforces a 2 MB limit on the formatted portfolio. It accepts 1–12 distinct releases and rejects incompatible model versions. Partial templates, policies, signed decisions and comparison files have separate import workflows.

## Interpret the result

| Exit code | Meaning |
| --- | --- |
| 0 | Every supplied release is eligible for owner review. |
| 1 | At least one release is on hold or deferred. |
| 2 | The input or arguments could not be evaluated. No partial results are emitted. |

For valid input, standard output contains one JSON object unless you pass `--human`. Invalid input produces an error on standard error. Use the exit code and parse the JSON when integrating with a local check or CI report. If you use npm to capture JSON, include `--silent` to suppress its banner.

- `asOf` is the evaluation time in UTC. `model` identifies the release evaluator. `exercise` identifies synthetic runs.
- `results[].index` is the release position in the file, starting at 1. `counts` groups statuses across the file.
- `impactMin` and `impact` bound modeled failed requests if the fault occurs. `cap` is the release allocation. Estimates describe requests, which may include retries.
- `flags` can identify an exhausted allocation, overrun, unknown overlap, source or policy problem, missing valid evidence, or deferral. Open the corresponding input in the browser to inspect evidence scope, expiry and conflicts.

The report omits names, source paths, reviewer comments and raw input errors. Counts and limits may still be sensitive. Use trusted input files and restrict who can see the output. This check does not authenticate the input or verify a signature. An eligible result is advisory and cannot authorize or deploy a change.
