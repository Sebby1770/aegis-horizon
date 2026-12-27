# Aegis Horizon 8.0

**Can you fit five release reviews into 90 minutes without raising the failure budget?**

Aegis Horizon helps engineering teams decide which work to fund before a release. It compares interventions, checks whether the evidence will still be current at review time and keeps services with shared dependencies out of the same slot. Run the six-service exercise in your browser or [build a portfolio](docs/portfolio-editor.md) of up to twelve releases.

[**Open the review planner**](https://sebby1770.github.io/aegis-horizon/#reviews) · [Watch the walkthrough](https://sebby1770.github.io/aegis-horizon/examples/command-tour.mp4) · [View the four slides](https://sebby1770.github.io/aegis-horizon/examples/review-meeting.pdf) · [Read the agenda](https://sebby1770.github.io/aegis-horizon/examples/review-agenda.html)

[![Review planner showing a twelve-day allocation, five tentative reviews in three slots and the tradeoff between budget and time.](assets/reviews-preview.png)](https://sebby1770.github.io/aegis-horizon/#reviews)

## What a fifth review costs

In the exercise, eight engineer-days can fund five reviews. Each service stays within its own limit. The catch is that the total modeled failures would rise from 180,000 to 355,000. Keeping the original ceiling makes the fifth review a **twelve-day decision**.

| Engineering budget | Slots available | Failure ceiling | Reviews scheduled | Effort used | Modeled failures |
| ---: | ---: | ---: | ---: | ---: | ---: |
| 8 days | 3 | None | 5 | 8 days | 355,000 |
| 8 days | 3 | 180,000 | 3 | 8 days | 180,000 |
| 10 days | 2 | 180,000 | 4 | 10 days | 95,000 |
| 12 days | 2 | 180,000 | 4 | 10 days | 95,000 |
| **12 days** | **3** | **180,000** | **5** | **12 days** | **70,000** |

1. Open **Review planner** and choose **Use working total**. Eligibility alone is insufficient. Evidence must remain valid through the close of each slot.
2. In the chart, choose **12 days and two slots**, then **12 days and three slots**. The extra slot lets Global Sign-in join the schedule. Mobile orders still needs fresh evidence.
3. Choose **Present** to walk through the decision or **Save agenda** for a printable report. **Preview in B** lets you inspect the changes before adopting them.
4. Try **Replan one minute later**. In the [saved example](examples/review-session.json), 21:29 UTC is the last start that fits all five reviews. At 21:30 the last slot closes exactly when the evidence expires.

The planner assumes the proposed work is complete before reviews begin. Delivery dates require a separate check. All figures above use synthetic data. The totals combine upper estimates for separate fault scenarios. The schedule is tentative and Aegis never grants approval or deploys a release.

Reproduce the example at its original evaluation time from the repository root.

```sh
node tools/plan-reviews.mjs examples/review-session.json \
  --exercise --as-of 2026-12-26T00:00:00.000Z --minimum-reviews 5 --human
```

[How the search works](docs/window-search.md) · [Planning CLI and exit codes](docs/plan-reviews.md) · [Agenda and calendar privacy](docs/review-agenda.md) · [Download the offline exercise](examples/command-center.html)

## What happens when traffic rises?

[**Release command**](https://sebby1770.github.io/aegis-horizon/) shows which releases share a dependency, how much capacity remains and where the working proposal would first exceed a failure limit.

[![Six services, the upstream systems they share and the first budget breach under stress.](assets/command-preview.png)](https://sebby1770.github.io/aegis-horizon/)


The working proposal brings the upper estimate down from 508,000 to 180,000 failures across separate fault scenarios. Add 20% traffic and 10% recovery time. Global Sign-in would reach 52,800 failures against its 45,000 limit. The portfolio total rises to 237,600.

[**Try the stress planner**](https://sebby1770.github.io/aegis-horizon/#reserve) with the default targets. Keep at least three releases eligible for review before stress. Under stress, keep all six within their individual limits and the portfolio at or below 180,000 failures.

| Allocation | Engineer-days | Eligible before stress | Within limit under stress | Stressed failures |
| --- | ---: | ---: | ---: | ---: |
| Working proposal | 8 | 3 of 6 | 5 of 6 | 237,600 |
| Reallocate within the existing budget | 8 | 4 of 6 | 5 of 6 | 155,760 |
| Cover every release | 10 | 4 of 6 | 6 of 6 | 204,600 |
| **First plan meeting all three targets** | **12** | **5 of 6** | **6 of 6** | **92,400** |

[![The stress planner plots feasible allocations by effort and stressed failures. Twelve engineer-days is the first match.](assets/reserve-preview.png)](https://sebby1770.github.io/aegis-horizon/#reserve)

1. Choose **Up to 8 days**. The lower total still leaves Card payments over its limit.
2. Set **Max. stressed failures** to `205000`. Ten days now suffice. The extra work isolates the Global Sign-in cohort.
3. Choose **Reset targets → Preview in B**. The twelve-day plan also isolates Catalog search. Compare both plans under the same stress point before choosing whether to adopt it.
4. Choose **Export → Save decision report** for a script-free HTML report that omits names by default. [Read the example](https://sebby1770.github.io/aegis-horizon/examples/decision-report.html) or reproduce it using the [saved scenario](examples/stress-session.json) and its original observation time.

```sh
node tools/plan-releases.mjs examples/stress-session.json \
  --exercise --as-of 2026-12-26T00:00:00.000Z --saved-stress --plan-b --human
```

These are synthetic, conditional fault estimates. They do not predict incident frequency, simultaneous failures or unique users affected. The model checks evidence separately. Operational work requires evidence for the actual release and mode, followed by an owner decision.

## How far can the rollout go?

Open [Rollout stages](https://sebby1770.github.io/aegis-horizon/#stages) on the current Global Sign-in release. With shared sessions even the smallest tested cohort exceeds its limit. Choose **Try isolation → Last fit**. A 15% cohort reaches exactly 45,000 modeled failures. **First breach** takes the cohort to 15.01% and the estimate to 45,030.

[![Shared and isolated release estimates by rollout percentage, with the first isolated breach selected.](assets/stages-preview.png)](https://sebby1770.github.io/aegis-horizon/#stages)

Set aside 20% of the budget and the maximum isolated cohort falls to 12%. Take any stage into Release review to see what evidence it needs. The rehearsal sends no deployment commands.

## Where two engineer-days go before stress

Suppose four releases need to be eligible for owner review, five must stay within their failure limits, and the sum of modeled failures must stay at or below 118,000. The cheapest of the three preset strategies to reach those goals takes **ten engineer-days**. Searching all 576 feasible combinations finds a way to do it in **eight**.

[Open Compare plans](https://sebby1770.github.io/aegis-horizon/#compare) and choose **Find a missed option → Preview in B → Use plan B**. The proposal isolates the rollout cohorts for Global Sign-in and Catalog search. Card payments remains over its limit. The original proposal is still in B.

| Six-service exercise | Engineer-days | Modeled failures | Within limit | Eligible for owner review |
| --- | ---: | ---: | ---: | ---: |
| Current releases | 0 | 508,000 | 4 of 6 | 3 of 6 |
| Meet more limits | 8 | 180,000 | 6 of 6 | 3 of 6 |
| Reduce failures | 8 | 113,000 | 5 of 6 | 3 of 6 |
| Prioritize review | 8 | 355,000 | 6 of 6 | 5 of 6 |
| **Custom allocation** | **8** | **118,000** | **5 of 6** | **4 of 6** |
| Meet more limits with four additional days | 12 | 70,000 | 6 of 6 | 5 of 6 |

- **Impact ranking** shows the contribution of each release. In **Allocation**, change individual actions or lock a release to its current configuration. The solver respects each team’s capacity and the shared budget.
- **Evidence desk** explains why meeting a numerical limit can still leave a release on hold. **Launch windows** schedules eligible cases around conflicts and evidence expiry.
- **Present** opens a [five-part decision meeting](examples/decision-meeting.pdf). **Briefing** generates a [one-page summary](examples/portfolio-brief.pdf) with owner actions. **Export → Save planning session** keeps the inputs and both plans for later.

The exercise replays synthetic exposure observations for isolation. Moving a recovery target earlier does not shorten a recorded rehearsal.

## How much headroom is left?

Start a fresh [Stress sweep](https://sebby1770.github.io/aegis-horizon/#sweep) with the default eight-day plan. Select **Proposed → Test last fit**. At 12.50% more traffic, Global Sign-in reaches its 45,000 limit exactly. **Test next breach** raises traffic to 12.51% and the estimate to 45,004. Open **Review** to inspect that case or narrow the sweep to a shared dependency.

## When should the rollout stop?

Open [Canary monitor](https://sebby1770.github.io/aegis-horizon/#canary) and select **First stop**. At minute ten, 220 of 10,000 canary requests failed against 17 of 10,000 controls. The difference has exceeded one percentage point for two consecutive minutes.

[![Canary replay with the first stop signal at ten minutes and a side-by-side comparison of canary and control failure rates.](assets/canary-preview.png)](https://sebby1770.github.io/aegis-horizon/#canary)

The synthetic trace contains 435 canary failures by the first stop and another 2,639 afterward. It cannot establish how many a rollback would have prevented. The full workspace accepts [paired local telemetry](docs/canary.md) for the matching release. The monitor cannot approve a release or trigger a rollout.


## When two teams have to restore six services

In [Incident room](https://sebby1770.github.io/aegis-horizon/#incident), choose **Current** and play the response. A separate exercise assumes all six releases experience a fault together. Detection takes two minutes and each team rolls back one service at a time.

[![Incident room showing the order of six rollbacks with two teams and alternatives for dispatch.](assets/incident-preview.png)](https://sebby1770.github.io/aegis-horizon/#incident)

Dispatching in list order gives 282,750 modeled failures. Minimizing failures cuts that to 199,830, but drops the number of releases within their limit from five to four. Choose **More limits met** and reduce detection to one minute. All six then fit, with 187,380 modeled failures. Aegis never sends a deployment command.

## Work offline or automate the comparison

On GitHub, choose **Download raw file** for the [portable command center](examples/command-center.html). Open the HTML file in a browser. All thirteen views run locally with synthetic inputs. Use the full workspace for importing releases, saving planning sessions and handing a proposal to an independent review.

The [planning CLI](docs/plan-releases.md) reproduces the exercise at the fixture’s original observation time. This command returns the eight-day allocation. Omit `--exact` to see the two-day shortfall when restricted to presets.

```sh
node tools/plan-releases.mjs examples/fleet.json --exercise \
  --as-of 2026-12-17T00:00:00.000Z --days 8 \
  --minimum-eligible 4 --minimum-within 5 --max-failures 118000 --exact --human
```

[Planning guide](docs/command-center.md) · [Stress planner](docs/reserve.md) · [Rollout stages](docs/rollout-stages.md) · [Decision reports](docs/portfolio-report.md) · [Portfolio editor](docs/portfolio-editor.md) · [Stress sweep](docs/stress-sweep.md) · [Canary monitor](docs/canary.md) · [Evidence desk](docs/evidence-desk.md) · [Launch windows](docs/launch-waves.md) · [Incident room](docs/incident-room.md) · [Read-only CI checks](docs/check-releases.md) · [Signed reviews](docs/release-review.md) · [Data flow](docs/data-flow.md)

## Review a single release

**Would you approve a 5% rollout if a shared session service exposed 40% of traffic?**

In the Global Sign-in exercise, the same fault leads to **120,000 modeled failed requests** with shared sessions and **15,000** with isolation. The release limit is 45,000. Can the team prove isolation works, or restore service fast enough to stay within budget?

[**Try the offline demo**](examples/aegis-horizon.html) · [Watch the 29-second briefing](examples/briefing.mp4) · [Read the one-page brief](examples/release-brief.pdf) · [Inspect a signed review](examples/signed-review.json)

On GitHub, open the demo file, choose **Download raw file** and open it in your browser. No installation or account is needed. Choose **Alternatives → Isolated rollout → Handoff**, then **Apply to review**. Try the expired rehearsal to see why an affordable plan can still be on hold.

[![The executive briefing compares four plans and shows the 105,000 fewer modeled failures from isolating the rollout](assets/briefing-preview.png)](examples/briefing.mp4)

## From a meeting to a decision

| Question | Where to look |
| --- | --- |
| Why stop the rollout? | **Present** walks through the decision, exposure, alternatives and a handoff. Previewing a plan leaves the review untouched until you apply it. |
| How fast would recovery have to be? | **Recovery** plots both plans against the release limit. Drag the chart or use the arrow keys. Test the budget boundary, then inspect the evidence. |
| What changed since the last proposal? | **Compare scenarios** holds up to six named plans. Compare inputs, exposure and eligibility at pin time and now. |
| Who needs to act today? | **Portfolio** prioritizes verified decisions by deadline, evidence gaps and lost eligibility. Search revisions and export a filtered action list. |

The full workspace adds scoped imports, a signing and replay workflow, a pilot lab, and a resilience studio with 11 missions. The optional team service handles shared summaries and read-only integrations.

![Global Sign-in review with a recovery chart showing the 45,000 failure limit and the 5.625-minute break-even time](assets/release-preview.png)

## Run locally

From the repository root, run `npm start` or `python3 tools/serve.py`. The loopback server requires Python 3. The browser app has no runtime npm dependencies. Start with the [command center](http://127.0.0.1:4173/), [executive briefing](http://127.0.0.1:4173/review.html#brief), [Release review](http://127.0.0.1:4173/review.html), [Portfolio](http://127.0.0.1:4173/review.html#portfolio), [Pilot lab](http://127.0.0.1:4173/review.html#pilot) or [Twin studio](http://127.0.0.1:4173/studio.html). Existing studio scenario links still open the original posture.

## Challenge the release

The Global Sign-in exercise assumes 100,000 eligible requests per minute, a fault that affects 20% of exposed requests and a 15-minute recovery. The release owner allocates 45,000 of the 180,000 failures left in the service budget.

| Rollout | Effective exposure | Modeled failed requests | Decision |
| --- | ---: | ---: | --- |
| Isolated | 5% | 15,000 | Eligible for owner review with current proof |
| Shared sessions | 40% | 120,000 | Hold, 75,000 above the limit |
| Full launch | 100% | 300,000 | Hold, 255,000 above the limit |
| Defer | 0% | 0 | Reassess before launch |

1. Switch between **Shared** and **Isolated**. Choose **Traffic exposure** to inspect the paths and the source of the exposure assumption. Double restore time and watch affordable exposure halve.
2. In **Evidence**, expire the isolated rehearsal. The model still gives an impact estimate, but eligibility changes. Try a conflict and record a reviewer's disposition.
3. Compare interventions at four engineer-days, then reduce available capacity to one. **Record decision** captures the rationale, reviewer, next action, stop conditions, dissent and next review date.
4. Open **Portfolio** to inspect dependencies, replay a decision under another policy, print a brief or create a revision. Verify the signed file in a fresh browser and check its key fingerprint with the signer.
5. In **Pilot lab**, run ten historical exercises. Inspect the missed limit before interpreting the averages. Log actual outcomes separately to measure preparation time, corrections, follow-up and estimate error.

All included cases are synthetic. The estimates describe failed requests if a specific fault occurs. Aegis does not forecast incident likelihood, identify affected people or deploy changes. The [field guide](docs/release-review.md) covers units, source formats, limitations, the rehearsal and a 90-day pilot protocol.

## Choose a sharing boundary

- **Command center** can import up to 12 releases, including working copies of verified local decisions. JSON exports contain complete scenario inputs and observation details. The CSV and printable brief include service and owner names. Treat exported artifacts as sensitive. All three are unsigned.
- **Portable demo** contains only synthetic exercises. **Download brief** in a live review exports an unsigned, script-free snapshot. Service, build, environment and owner names are optional. Metrics and dates remain visible.
- **Comparison files** include full scenarios, sources and evidence. Pins stay in this tab unless saved. **Export actions CSV** includes the owners and next actions in the selected queue filter. Review the contents before sharing.
- **Local review** works offline after the page loads. Use **Export scenario JSON** to keep work in progress. Signed decisions and their outcomes stay in this browser until exported, shared or deleted. The redacted summary omits names, service details and free text. Review the remaining measurements before sharing.
- **Team reviews** requires a separately configured [managed service](managed/README.md) and an authenticating proxy. Connecting, sharing a selected summary, previewing a catalog or Prometheus aggregate, and requesting a constrained draft are explicit actions. The static app works without this service. See [data flow and retention](docs/data-flow.md).
- **Signing** requires WebCrypto on localhost or HTTPS. New device keys use non-extractable private keys. The browser normally persists them in IndexedDB. On macOS, WebKit 26.5 and 27.2 use a session key for first-time signing because those versions can stall on the storage write. Existing device keys are reused. A legacy key in local storage is retained until migration succeeds. If persistence is unavailable, keep your signed downloads and verify the fingerprint again after a reload. Device signatures bind content to a key. Establish reviewer identity and the credibility of evidence independently.

## Explore the twin studio

The eleven tabletop missions cover healthcare, ports, treasury, research, civic sensors, water, orbital logistics, rail, power, aviation and manufacturing. Board, SOC and Trust now use the same underlying model. Each chart uses the same 30-, 90- and 180-day results as its summary and report. The CSF function values are Aegis exercise scores.

1. Open **Care Mesh → Map details** to inspect the patient continuity ledger and its trust paths. Capture a baseline in **Mission controls → Snapshots**.
2. Open **System twin → Plan**. Enable **Signed system evidence** and leave the privacy boundary in place. Compare all 16 plans and inspect the current and target CSF exercise scores. Change effort, deadlines, requirements or proof prerequisites before applying the plan.
3. Open **Mission briefing → Evidence Ledger** and record a dated, scoped review. A control switch alone cannot satisfy a claim. Save the profile and compare a later snapshot with the baseline.
4. Step through the tabletop timeline. Use **Policy packet** to print or export the policies, techniques, timeline and evidence.

On narrow screens, expand **Mission controls** to change the sector, lens, horizon, pressures or safeguards.

## Read the studio model

| View | What to look for |
| --- | --- |
| System twin | The crown jewel, its neighboring assets, and the path to recovery. **Heat** colors nodes by their catalog weight. **Sweep** varies agent authority while holding other settings constant. **Compare** scores two missions under the same conditions. |
| Decision summary | Integrity, continuity, decision load, and safeguard coverage under the current settings. The sliders represent agent authority, supplier coupling, and data gravity. |
| Posture analysis | Scores across the 30-, 90-, and 180-day horizons and the six NIST CSF 2.0 functions. The resilience index weights Protect and Recover more heavily. |
| Continuity faults | Assets without a path to the crown, single points of failure, bridge edges, and recovery-lane distances. Reachability treats the mission graph as undirected. Redundancy reaches 100 when all assets can reach the crown and no bridge edge can strand one. |
| Mission briefing | A five-beat continuity playbook, timed rehearsal actions, defensive policies with technique mappings, signals, and evidence to collect. |

Scores are deterministic outputs of the included scenario models. Teams can use them to compare assumptions during an exercise. The studio uses the local mission catalog for every calculation.

## Save, restore, and share studio profiles

- **Save** writes the current twin under the profile name. **Save As** lets you name another profile. **Load** restores its mission, lens, horizon, pressures, safeguards and evidence history.
- **Snapshot** records the scores and inputs at a point in time. The workspace holds up to 40 snapshots. Capturing a new one at capacity replaces the oldest entry in the list.
- **Export** in Local Profile downloads a JSON backup containing all named profiles, the active name, current settings, and snapshots. **Import** restores the current twin and merges the backup. If a name already belongs to different settings, the imported profile receives a numbered suffix. Re-importing the same backup reuses matching profiles and snapshot IDs. Existing snapshots have priority when the list is full.
- Studio saves profiles and snapshots together in an IndexedDB transaction, so two tabs can capture baselines at the same time. The first successful save migrates older local profiles and snapshots. Version 1 portfolio files still import. If the browser blocks the database, **Session only** appears. Export your current settings before closing the tab.
- **Share link** encodes a single scenario in the URL fragment, which stays in the browser during an HTTP request. Anyone with the link can read the settings it contains.

## Export and verify a policy packet

Open **Policy packet** and choose a format. JSON contains the modeled posture, controls, CSF scores, playbook, policies, and evidence. CSV groups policies, techniques, timeline, and evidence into two columns. Markdown and **Print** produce a human-readable briefing.

**Sign** downloads JSON with a local ECDSA P-256 device signature. **Verify** checks a downloaded packet in the browser, including JSON from earlier releases. A digest match checks the payload against the SHA-256 value in the file. A valid signature also binds the payload to the included public key. Establishing who controls that key requires an independent trust decision. The verifier reads the file locally.

WebCrypto is available on HTTPS and localhost in supported browsers. Without it, plain JSON export still works and records the digest as unavailable.

## Studio keyboard shortcuts

| Key | Action |
| --- | --- |
| `/` | Find a sector |
| `R` / `N` / `0` | Start, advance, or reset the rehearsal |
| `[` / `]` | Previous or next beat |
| `S` | Sign and download the JSON packet |
| `?` / `Esc` | Open keyboard help or close a dialog |

## Regenerate the public examples

Run `npm run demo` to rebuild the portable HTML, saved scenarios and anonymous reports from the built-in exercise. The test suite checks those files against the source. After installing the browser tools below, `npm run capture` refreshes the screenshots, both slide decks and the one-page brief from a fresh Chromium session. Add `-- --tour` to record the captioned MP4. Recording also requires FFmpeg on the path. These commands overwrite the corresponding files in `assets/` and `examples/`.

## Validate

Use Node 24 for the test suite. Run `npm test` for the install-free evaluator, import, catalog, pilot, graph, workspace and signature checks. In a full clone that includes commit `45b53a6`, run `node tools/v25-baseline.mjs` to reproduce the original role, chart and evidence discrepancies and the 40,095 safeguard comparisons.

For the browser regression suite, run the following from the repository root.

```sh
npm ci
npx playwright install chromium
npm run test:browser
npx playwright install firefox webkit
npm run test:engines
```

Run the managed tests in an isolated environment after installing the browser tooling. The tests use an ephemeral local database, a simulated identity proxy and provider fixtures. No provider accounts are needed.

```sh
python3 -m venv "$HOME/.aegis-horizon/venv"
. "$HOME/.aegis-horizon/venv/bin/activate"
python -m pip install -r managed/requirements.txt
python -m unittest discover -s managed -p 'test_*.py'
node managed/browser-test.mjs
```

## Project layout

- `review.html` and `src/review*.js` present the review, journal and signed records. `src/release-model.js` owns the calculation, evidence and import contract.
- `src/briefing.js` and `src/recovery-curve.js` power both the review and the portable demo. Run `npm run demo` after changing their dependencies, styles or dialog markup. `npm test` checks that the generated file matches those sources.
- `src/scenario-workbench.js` compares unsigned proposals. `src/portfolio-ops.js` groups verified decisions into current actions and prior revisions.
- `src/historical.js` and `src/pilot-planning.js` provide historical replay, reviewer feedback and the operating case.
- `src/studio-evidence.js`, `src/studio-planner.js` and `src/safeguard-plans.js` manage claim history and constrained planning.
- `src/window-search.js` jointly prices interventions and review schedules. `src/review-window.js` shares the budget chart and deadline calculations across the browser and `tools/plan-reviews.mjs`.
- `src/strategy.js` compares working plans. `src/evidence-desk.js` forecasts evidence deadlines, `src/launch-waves.js` schedules owner reviews and `src/incident-room.js` optimizes simulated recovery queues. `src/council.js` builds the decision meeting.
- `index.html`, `src/command.js`, `src/fleet-model.js` and `src/command-plan.js` connect the portfolio to the shared evaluator. `tools/build-command.mjs` packages the offline exercise.
- `src/assurance-lab.js` and `src/rollout-replay.js` model sensitivity and recovery timing. `tools/check-releases.mjs` evaluates local files for automation.
- `studio.html` and `src/styles.css` define the responsive studio.
- `src/data.js`, `src/score.js`, and `src/techniques.js` hold the missions, scoring model, graph analysis, and defensive technique catalog.
- `src/app.js` connects the controls, canvas, reports, and file operations. `src/portfolio.js`, `src/sanitize.js`, `src/share.js`, `src/focus.js`, and `src/sign.js` handle saved workspaces, data validation, links, keyboard focus, and cryptography.
- `tools/` contains the Node tests and static validation. Release history is in [the changelog](CHANGELOG.md).

GitHub Pages can serve the static app from the repository root on the `main` branch. Keep all private data and operational settings outside the repository. The included `.nojekyll` file supports serving the application directly.

## Security

Aegis Horizon is for education, planning, tabletop exercises, and defensive resilience work. See [the security policy](SECURITY.md) for supported versions and reporting.
