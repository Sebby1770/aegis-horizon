# Release review field guide

## Run a meeting without a server

Download [the portable exercise](../examples/aegis-horizon.html) and open the saved HTML file in a browser. The first screen is the shared-session decision. Use the arrows or the numbered chapters to navigate. **Escape** or **Exit** returns to the exercise and discards any preview. **Apply to review** carries the selected plan back to the chart. Reloading starts a fresh session.

The exercise selector can introduce unknown overlap, expired evidence or an exhausted budget. Each uses the same evaluator as the full workspace. No imported data, saved plans, signing keys or managed connections travel with this demo. A [29-second recording](../examples/briefing.mp4) shows the flow.

In the full workspace, **Present** starts from the active review. Changing the plan preserves real observation scope. Synthetic fixtures can model different modes with their original expiry dates. The **Handoff** chapter can download a script-free HTML snapshot for reading or printing. It omits observation text, digests and source paths. The opt-in name field includes the service, build, environment and owners. The snapshot is unsigned and will age. Use a verified review record for a decision.

## A five-minute rehearsal

Load [Release review](http://127.0.0.1:4173/review.html) using `npm start` from the repository root. The exercise works with the network disconnected once the page loads. Keep a copy of the [brief](../examples/release-brief.pdf), [signed packet](../examples/signed-review.json) and [recording](../examples/walkthrough.mp4) for an offline meeting. The sample packet and PDF use a fixed exercise date of 6 December 2026 UTC. **Reset demo** creates a fresh synthetic scenario without erasing saved decisions.

| Time | Action | What to check |
| --- | --- | --- |
| 0:00 | Choose **Isolated** and ask whether the team would release to 5% of traffic. | The 15,000 modeled failures fit a 45,000 limit. A release owner still needs to decide. |
| 0:30 | Open **Release options**. | Full exposure reaches 300,000. Deferral avoids the change during the modeled window. |
| 1:10 | Choose **Shared**. Open **Traffic exposure → Inspect dependency paths**. | Session sharing puts another 35% of traffic at risk. Ask which observation supports that assumption. |
| 2:00 | Change **Time to restore** to 30 minutes. Open **How is this calculated?** | Affordable exposure falls from 15% to 7.5%. |
| 2:50 | Restore 15 minutes, choose **Isolated**, then **Expire proof**. | Impact stays at 15,000. Eligibility changes to a hold. **Load rehearsal** creates fresh evidence only in exercises. |
| 3:45 | Enter a reviewer and a next action, sign, and download **Signed JSON**. | In a fresh browser, use **Portfolio → Verify & replay**. Edit a copy of the JSON and verify that it fails. |
| 4:35 | Return to the decision and print the brief. | Ask the owner what test would justify reversing it and when the team should meet again. |

The sample key fingerprint is `4c91266ec99088cd4fd434b6d8a433cbe9394b001fee45abc1c71d8cd564a566`. The sample uses a disposable exercise key. For a real review, confirm the key independently with the reviewer. A valid signature can also cover a mistaken assumption.

## Challenge a working plan

Use **Recovery** to compare the selected rollout with a reference option. The chart shows failed requests for a conditional fault. A shaded band represents the range of possible outcomes when cohort overlap is unknown. The upper bound drives the recommendation. Use **Test budget limit** to try the longest representable restore time within the allocation. For shared sessions, 5.625 minutes fits exactly, but a 15-minute rehearsal cannot substantiate that assumption. A shorter rehearsal is still required.

**Undo** and **Redo** retain up to 40 working edits in memory. Use Ctrl or Cmd + Z, and add Shift to redo. Each drag counts as one edit. Switching service, build, environment or data type, changing connector status, opening a revision, loading a pin or resetting the exercise starts a new history.

**Compare scenarios** accepts up to six named pins. Choose **Pin comparison** before changing inputs. Expand the comparison to inspect individual values and evidence dates. The impact difference is only shown for matching service, build, environment and data type. A plan can lose eligibility while pinned. Renaming or loading it never extends the evidence lifetime. **Load** replaces unpinned edits and starts an independent working review.

Saving a pin on this browser is optional. The exported JSON contains full inputs, source references, names and observations. Keep the file private. A comparison file is unsigned. The importer validates its schema, names, model, timestamps and size, then evaluates the inputs again. File contents never become a signed decision through import.

## Run the action queue

Open **Portfolio** to see current decisions. Scope applies to the queue, shared dependencies and history. Queue filters can overlap. An overdue hold with a missing rehearsal appears in multiple counts. Upcoming means due within the next 24 hours. **Lost eligibility** means a previously eligible or approved plan no longer passes when checked against its original policy. A review due now is overdue.

A newer signed revision replaces its linked parent only within the same signing key, service, environment and data type. Concurrent branches remain visible. Future-dated records remain in history and enter the queue when their evaluation time arrives. Search history for a reviewer, build, owner, dependency or record ID. **Export actions CSV** includes the entire active queue filter, including rows beyond the first five. The history search is separate. The file includes names and next actions.

## Model contract

The [evaluator](../src/release-model.js) accepts a scenario and a timestamp. It returns an immutable result. The selected rollout, arithmetic, policy, evidence checks and alternatives are frozen into a signed review. The release model has no dependency on the studio’s 0–100 exercise scores.

| Quantity | Unit and treatment |
| --- | --- |
| Eligible traffic | Requests per minute, including only requests in the objective. Document how retries are counted. |
| Scope | Percentage of eligible traffic. Shared exposure equals rollout plus shared share less overlap. If overlap is unknown, the lower bound is the larger cohort and the upper bound is the sum capped at 100%. A nonzero range blocks eligibility. |
| Conditional failure | Incremental failed requests as a percentage of exposed traffic under this specific fault. |
| Restore duration | Minutes from the start of customer impact through detection and restoration. |
| Conditional impact | Traffic × exposure fraction × conditional failure fraction × duration. Round up to a whole failed request. This calculation assumes constant rates. |
| Failure budget | Round eligible window requests × (1 − success objective) down, subtract failures already spent and floor the balance at zero. |
| Release limit | Round remaining balance × policy allocation fraction down. Equality passes the numeric test if the limit is positive. |
| Evidence | Exposure and recovery each need a current, scoped, reviewed observation. Measurements above the assumed maximum block that claim. A conflicting observation needs explicit disposition. |
| Time | Include a timezone on each timestamp. The reliability window must be complete and at most 24 hours old. An observation or policy expires at its expiry timestamp. |

The example uses 4.32 billion requests and a 99.95% objective. That permits 2.16 million failures. After 1.98 million failures, 180,000 remain. A 25% allocation permits 45,000 for this release. At 100,000 requests per minute, 40% exposure, 20% incremental failure and a 15-minute recovery, the estimate is 120,000. The gap is 75,000. The numbers measure conditional request failures. Unique users, likelihood, revenue and avoided incidents require separate evidence.

The path diagram explains the scope assumption. Directed dependencies include source, requirement, sharing and fallback capacity. The graph alone cannot establish the traffic percentage. Fallback capacity is context for reviewers. It does not automatically reduce the estimate. The evaluator rejects duplicate edges and cycles.

## Make the trade-off explicit

| Intervention | Engineer-days | Exposure | Restore | Failed requests | Headroom |
| --- | ---: | ---: | ---: | ---: | ---: |
| Keep the proposed shared rollout | 0 | 40% | 15 min | 120,000 | −75,000 |
| Rehearse faster recovery | 2 | 40% | 5 min | 40,000 | 5,000 |
| Isolate the cohort | 4 | 5% | 15 min | 15,000 | 30,000 |
| Do both | 6 | 5% | 5 min | 5,000 | 40,000 |

With four engineer-days the middle two choices fit. One day leaves a hold. The costs and five-minute recovery target in this table are exercise assumptions. **Try** evaluates the change and runs the proof checks again. A rehearsal that took 15 minutes cannot substantiate a five-minute recovery. The separate **Twin studio → Plan** planner supports editable effort, team, lead time, prerequisites, exclusions, mandatory safeguards and proof requirements for all 16 combinations. Lead times run sequentially. Reopening the planner resets its estimates.

## Prepare an import

Use the JSON examples as templates. All bundled files are synthetic. Fixed-date observations deliberately age out. A historic packet can continue to verify while a new evaluation needs refreshed evidence. Preview every file before applying it. Cancel leaves the working scenario intact.

| File | Purpose and constraints |
| --- | --- |
| [Full release](../examples/global-sign-in.json) | All inputs, including owner, policy, directed paths, source labels and evidence. Use **Export scenario JSON** to save unsaved changes. |
| [Service](../examples/service.json) | Start a separate Account Search exercise with no proof. Change the service, build, environment and assumptions together. |
| [Reliability](../examples/reliability.json) | Apply to Account Search after loading the service. Include the aggregate window, source and unit map. Replacing the same window updates the aggregate once. |
| [Rehearsal](../examples/rehearsal.json) | Add reviewed observations to that service. Provide unique IDs, a claim, scope, reviewer, source digest, observation time, review time and expiry. A superseding record needs a rationale. |
| [Policy](../examples/policy.json) | Apply to Global Sign-in. The example changes the allocation to 20% and the release limit to 36,000. Scope must match the service, environment and exercise type. Change the policy version when changing its terms. |

Use fractional percentages in percentage points, so five percent is `5`. Percentages and rates support up to six decimal places. Local JSON uploads are limited to 2 MB. Use aggregate data and aliases. Keep provider credentials, private keys and customer identifiers out of all files. Source digests are supplied by the evidence producer. Validate those source files separately with the owner. The importer cannot establish whether a person, observation or source is genuine.

## Decision lifecycle

1. **Record decision** saves an ECDSA P-256 signature over a canonical representation that includes the inputs, digest, model result, public key, decision, owner, review time and parent reference. Signing requires HTTPS or localhost. Keep the signed download if the record matters.
2. **Verify & replay** checks the signature and digests and reruns the recognized model at the archived clock. Altered inputs, inconsistent results or unsupported versions fail. Verify older studio packets in the studio's **Policy packet** menu.
3. **Portfolio** groups the latest local revisions by dependency, shows proof gaps and overdue reviews, and compares shared holds with the original isolated alternatives. A revision signed using another key stays independently visible. Cohort percentages apply within each release. Do not add impacts across releases without a deduplication model.
4. Open the record to compare today's evaluation with the archived result. A compatible working policy can change the limit. **Open as revision** makes an editable copy. Sign it to keep both versions. Declared approval is a human statement and performs no deployment.
5. **Delete locally** removes the decision and its paired outcome in this browser. Shared copies, downloads, backups, other revisions and device keys have independent lifetimes. Clear the origin’s site data to reset the entire workspace, including the signing identity.

## Pilot protocol

| Period | Evidence to collect | Decision |
| --- | --- | --- |
| Days 1–14 | Observe normal preparation and six prior decisions across two teams. Pair by service and complexity. | Agree on the denominator, proof owners and definition of done. |
| Days 15–42 | Use **Pilot lab → Comprehension and team feedback**. Record elapsed seconds, misunderstood labels and what each of five new reviewers could explain. | Aim for at least four who explain the decision, main uncertainty and reversal condition within 90 seconds. |
| Days 43–60 | Replay at least ten cases with data available before the event. Inspect drift and every missed limit by service class. | Investigate any false reassurance before using this in a live meeting. Retire the model if it repeatedly underperforms the simple baseline. |
| Days 61–90 | Log six comparable signed reviews across both teams. Include cleanup and import time, corrections, unsupported claims, actual impact and follow-up. | Target 30% lower median preparation time, an accountable owner and due date on every decision, and both teams asking to return. |

The example replay deliberately includes a miss. Identity-3 was eligible at 30,000 modeled failures and reached 58,080 against a 45,000 limit. The ten exercises produce a mean absolute error of 12,915 requests versus 29,373 for rollout-only estimation. These synthetic cases demonstrate the comparison and cannot establish real-world accuracy. No pilot outcomes are preloaded.

Keep exercise and operational data separate. Pilot feedback and historical previews live in the current tab. Download feedback before reloading. The paired-outcome export removes service names and record IDs and substitutes team aliases. The exported measurements can still be identifying. Review them before sharing.

**Operating case and break-even** uses editable assumptions. At 808 hours of total effort and half an hour saved per review, the time-only break-even is 1,616 reviews before maintenance. At four reviews per team per month, 34 teams would reach that threshold over a year. Compare the assumptions with observed effort and measured savings before making an investment decision.
