# Data flow and retention

A standalone release review needs only the static files. A managed pilot additionally needs the [team service](../managed/README.md), an authenticating proxy, and an operator-approved storage and retention policy. The included server is a reference implementation for a bounded pilot. Run the integration tests in your environment before granting access to organizational data.

```mermaid
flowchart LR
  file[Local JSON] --> preview[Preview and confirm]
  preview --> planning[In-memory release portfolio]
  editor[Private portfolio draft] -->|Review and apply| planning
  local -->|Verify and copy selected inputs| planning
  trace[Local canary samples] --> replay[In-memory canary replay]
  planning -->|Match release scope| replay
  replay --> summary[Unsigned canary report]
  planning -->|One same-origin working copy| model
  planning --> export[Unsigned JSON, CSV or printed brief]
  preview --> model[Browser evaluator]
  model --> local[(Local signed reviews)]
  key[(IndexedDB device key)] --> local
  local --> download[Full or redacted download]
  local -->|Selected summary only| proxy[Authenticated proxy]
  proxy --> service[Team service]
  service --> ledger[(Team event history)]
  service -->|Read only| catalog[Service catalog]
  service -->|Read only| metrics[Prometheus]
  service -->|Five decision fields on request| draft[Optional draft provider]
  catalog -->|Template via service| preview
  metrics -->|Aggregate via service| preview
```

## Minimum information for a pilot

| Data | Responsible owner | Why it is needed | Timestamp and lifetime |
| --- | --- | --- | --- |
| Service, build, environment, dependency names and owner | Service team | Bind scope to one release and group shared dependencies | Frozen at evaluation. Working inputs last until reset or reload unless exported or signed. |
| Aggregate rate, request count, failures and objective | Reliability team | Compute conditional impact and remaining budget | Completed window with start and end. An end older than 24 hours blocks release eligibility. |
| Exposure, recovery and source references | Rehearsal reviewer | Challenge the assumed incident scope and duration | Observation, review and expiry times. Keep the history in the signed packet for replay. |
| Allocation, policy source, version and effective dates | Policy owner | Allocate the remaining budget to one release | Version pinned at evaluation. Set effective and expiry dates for time-limited policies. |
| Disposition, conditions, dissent, reviewer and next action | Release owner | Document the decision and follow-up | Evaluation time and next review date. Local retention lasts until explicit deletion or site-data removal. |
| Actual failures, team alias, preparation times, corrections and outcome | Pilot coordinator | Evaluate misses and preparation effort | Linked to one signed review until deleted. Session feedback and replay previews clear on reload. |
| Selected summary and receipt events | Team administrator | Share a decision and verify its history | Received at the service. Administrator deletion or a scheduled purge removes the payload. Signed event metadata persists. |

Use an approved retention period for each class before a live pilot. A due date or expired observation changes a review’s meaning without deleting its history. Local browser storage is origin-specific and unencrypted by the app. Use a dedicated, trusted origin and browser profile. Purge downloads, exported histories, restored copies and backups separately. Never store credentials, identity configuration or private keys in this repository.

## Three different trust checks

- A **device signature** binds a full record to an embedded key. Independently verify the fingerprint with the signer. A verifier also recomputes the original assessment. Neither step authenticates the uploaded source material.
- A **service signature** authenticates a team event and its payload digest. A shared summary is a submission from an authorized account. The server does not receive the full local proof or independently certify the client's arithmetic. Keep the original signed packet for an independent review.
- A **source review** checks the underlying observation, its digest, representativeness and scope with its owner. Exercise data belongs in an isolated dataset. A person editing a file can mislabel its origin.

The optional draft provider receives only disposition, failed requests, release limit, exposure and recovery duration. It selects the order of supported statements and a follow-up question. The service supplies numeric facts and references. A failure falls back to a local template. The model cannot modify eligibility or write a decision.

## Portfolio and release handoff

Release command 8.0 starts with synthetic inputs. Planning, search, simulations and the [portfolio editor](portfolio-editor.md) run in the browser. A draft holds a copy of the current inputs. **Apply portfolio** replaces the working set after preview. **Verified decisions** copies selected inputs from the local journal after verification. Neither action modifies a signed record.

A portfolio contains 1–12 unique service, build and environment combinations. Inputs and observations must all be synthetic or all operational. The file picker accepts up to 12 JSON files totaling 2,000,000 bytes. Load a planning session on its own. Its original row order keeps locks and actions attached to the intended releases. The evaluator checks the inputs and recomputes eligibility at load time. A source label or a file’s declared origin cannot verify an observation.

The [canary monitor](canary.md) accepts one local JSON trace of up to 256,000 bytes. It holds 1–120 consecutive one-minute samples with timestamps, request and failure counts for both groups and a fatal-event flag. The service, build, environment, rollout mode, rollout percentage, policy version and synthetic flag must match. Operational releases start without telemetry. An invalid replacement clears the previous trace. Samples stay separate from evidence and the historical budget window.

Reloading or closing the tab clears the working portfolio, drafts, locks, simulations and telemetry. Loading another portfolio clears the trace. Browser downloads, printed copies, calendar entries and signed reviews have independent lifetimes. The portable exercise uses synthetic data only, with no file imports, journal access or automatic persistence.

### Inspect unsigned exports before sharing

| File or printout | Information included |
| --- | --- |
| Scenario, current inputs or proposed inputs (JSON) | Full release inputs, owners, sources and underlying evidence. Portfolio exports omit strategy settings and locks. |
| Planning session (JSON) | Original scenarios, timestamp, budgets, objectives and locks for A and B. Version 4 stores the review search constraints and optionally the separate comparison stress point and goals. Schedules and eligibility are recalculated at load time. With no review constraints, a stress test uses version 3, custom interventions use version 2 and preset-only sessions use version 1. Sessions omit draft edits, raw telemetry, simulated renewals and other drill settings. |
| Allocation or evidence CSV | Release and owner details, with intervention costs, estimates and review status in the allocation file, or evidence actions in the evidence file. |
| [Stress sweep](stress-sweep.md) report (JSON) | Evaluation time, release numbers, numerical limits, estimates for both plans, selected increases and first breach thresholds. Omits names, dependency identifiers and evidence. |
| [Stress planner](reserve.md) comparison (JSON) | Stress point, goals, capacity, action codes, numerical estimates, lock state and row numbers. Names and evidence are omitted. |
| [Rollout stages](rollout-stages.md) rehearsal (JSON) | Assumed overlap, rollout steps, reserve, numerical limits and estimates. Omits names and evidence. |
| [Review agenda](review-agenda.md) (HTML) | Script-free comparison of working and candidate plans with release numbers, UTC times, cutoffs, actions, failure totals and exclusions. Service, build, environment and owner fields require a per-download opt-in. |
| [Decision report](portfolio-report.md) (HTML) | Script-free snapshot of two proposals, stress, incident response and review status. No names by default. Opting in adds service, build, environment and owner. |
| Canary report (JSON) | Full replay interval, guardrails, release status, aggregate failure counts, first stop and final signal. Omits release identifiers and raw samples. |
| Presentation or printed briefing | Service names and modeled results. The briefing includes owner actions. |
| Review calendar (ICS) | Review times and release numbers. Opting in adds service names and builds. Importing a calendar can sync it to another account. Aegis sends no invitations. |

Even without names, timestamps, counts and row numbers can identify an incident or release when combined with other records. Treat exported files as sensitive. The [planning CLI](plan-releases.md) reads local inputs without contacting external systems.

### Open a working copy in Release review

Opening a release sends a full scenario, including evidence, to a new same-origin review tab. This also applies when opening a stressed scenario from the sweep or a rehearsal from Rollout stages. Changing the cohort or route in the stage rehearsal clears evidence from the working copy. The sender checks the receiving window, page and origin. The receiver checks its opener and origin, validates the scenario and disconnects from its opener. The URL contains only a handoff marker. If the new window is blocked or the handshake times out, a scenario download is available. Recheck changed assumptions and scope before signing.

## Rehearse deletion and restoration

1. In a clean profile, sign a synthetic decision, download the full signed JSON, and log one outcome. Verify that the redacted export omits the service, owner, reviewer, source material and free text.
2. Choose **Delete locally**, reload and confirm that both decision and outcome are absent. Re-import the signed decision using **Verify & replay**. The outcome must remain absent.
3. For a managed pilot, publish a synthetic summary, export the signed team history and record its head in an independent location. As administrator, delete that summary. Verify that the payload is gone and that the removal event remains after restarting the service.
4. Follow the [rotation, backup and recovery procedure](../managed/README.md#verify-rotate-and-recover) in an isolated environment. Verify against independently held public keys and the expected history head. Reapply any deletions that occurred after a restored backup before allowing access.

The automated checks exercise local deletion, verification, team isolation, revoked access, provider failures, key rotation, retention and restoration using temporary data. A production identity provider, actual provider credentials, operator-managed backups, and real meetings require separate validation.
