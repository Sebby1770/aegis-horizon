# Data flow and retention

A standalone release review needs only the static files. A managed pilot additionally needs the [team service](../managed/README.md), an authenticating proxy, and an operator-approved storage and retention policy. The included server is a reference implementation for a bounded pilot. Run the integration tests in your environment before granting access to organizational data.

```mermaid
flowchart LR
  file[Local JSON] --> preview[Preview and confirm]
  preview --> planning[In-memory release portfolio]
  local -->|Verify and copy selected inputs| planning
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

The command center starts with synthetic inputs. Loading a file or selecting **Verified decisions** creates a tab-local working portfolio. The selected release, capacity, objective, proposed plans and locks stay in memory. No local record is changed by running a simulation. JSON files include full inputs, including underlying evidence. A CSV contains release names, owners, estimates and status. A printed briefing includes owner actions. Close the working tab to discard its state and remove any exported files separately.

A saved planning session is unsigned. It includes all release inputs, owner names, underlying evidence, the timestamp and both strategies with their locks. Loading requires the complete portfolio in its original order. The tool recalculates results instead of trusting a saved verdict. Neither the evidence renewal simulation nor the drill controls are stored. The capacity CLI reads the same inputs without contacting external systems.

The evidence CSV includes owner names and actions. The presentation may include service names. The review calendar uses anonymous release numbers by default. Choosing to include names adds builds and services. Importing a file into a calendar app may sync it to a connected account. Aegis sends no invitations. Inspect exports before sharing.

Opening a release sends a structured copy to a new same-origin review tab. The sender checks the receiving window, page and origin. The receiver checks its opener and origin, validates the scenario and disconnects from its opener. The URL contains only a handoff marker. If the new window is blocked or the handshake times out, a scenario download is available. The portable command center only includes synthetic cases and explicit exports.

## Rehearse deletion and restoration

1. In a clean profile, sign a synthetic decision, download the full signed JSON, and log one outcome. Verify that the redacted export omits the service, owner, reviewer, source material and free text.
2. Choose **Delete locally**, reload and confirm that both decision and outcome are absent. Re-import the signed decision using **Verify & replay**. The outcome must remain absent.
3. For a managed pilot, publish a synthetic summary, export the signed team history and record its head in an independent location. As administrator, delete that summary. Verify that the payload is gone and that the removal event remains after restarting the service.
4. Follow the [rotation, backup and recovery procedure](../managed/README.md#verify-rotate-and-recover) in an isolated environment. Verify against independently held public keys and the expected history head. Reapply any deletions that occurred after a restored backup before allowing access.

The automated checks exercise local deletion, verification, team isolation, revoked access, provider failures, key rotation, retention and restoration using temporary data. A production identity provider, actual provider credentials, operator-managed backups, and real meetings require separate validation.
