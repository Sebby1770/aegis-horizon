# Changelog

## [8.0.0] — 2026-12-27

- Plan engineering work and tentative owner reviews together. Compare review counts across budgets and slot limits while enforcing evidence cutoffs, conflicts and an optional portfolio failure ceiling.
- Test the last viable start with the selected actions, then replan one minute later. Inspect every change or send the candidate to Compare plans.
- Download a printable, script-free agenda and private calendar events with identifiers omitted by default. The portable exercise also supports these exports.
- Save review constraints in version 4 planning sessions, reload them against the current clock and reproduce the decision with the read-only review CLI. Existing planning sessions and signed release records remain compatible.
- Keep simultaneous Twin studio snapshots from separate tabs in a single transactional store. Migrate existing profiles on the first successful save.

## [7.0.0] — 2026-12-26

- Test the working proposal against traffic growth and slower recovery. Trace the first numerical breach and send that stress point into the exact allocation search.
- Compare the original and replacement plans under the same assumptions. Preview the new work before adopting it. Reproduce the stressed search in the read-only planning CLI.
- Rehearse progressive rollout stages, reserve capacity and review a specific cohort without inventing exposure evidence.
- Export a standalone decision report with release identifiers omitted by default. The report uses no scripts or network resources.
- Update the offline command center, comparison workflows, screenshots, walkthrough and planning guide. Keep the existing evaluator and signed decision format intact.

## [6.0.0] — 2026-12-24

- Search all feasible allocations under team limits and locks. Compare the smallest budget with the three presets, preview individual trade-offs, and change work release by release. Restore custom allocations in version 2 planning sessions.
- Rank releases by reduction in modeled failures, with current and proposed values on one scale and a threshold marker per row.
- Build or revise a portfolio in the browser and review the effects on scoped evidence before replacing the working inputs.
- Stress a portfolio or one dependency across 49 traffic and recovery combinations. Find the first increase in traffic that breaks a limit and open that case in release review.
- Compare paired canary and control samples, replay the first stop signal and export a decision trace. No rollout or rollback is executed.
- Extend the offline command center and the read-only CLI. The signed evaluator and journal format are unchanged.

## [5.0.0] — 2026-12-21

- Compare independent engineering plans with separate locks. Prioritize release eligibility or search 219 budget and objective combinations for the least effort that meets a set of targets.
- Inspect the expiry forecast and owner queue in Evidence desk. Rehearse renewals separately from recorded proof and export a factual worklist.
- Schedule eligible reviews around owner conflicts, active dependencies and deadlines. Download a tentative calendar with names omitted by default.
- Compare rollback queues in Incident room using the number of available response teams and a detection delay. Replay the group response or isolate a shared dependency.
- Save and restore two planning strategies with the portfolio, recomputing all derived results. Use the read-only capacity planner from a terminal.
- Present a five-part decision meeting from the working proposal, print it to PDF and search releases or workspaces with Ctrl+K or Command+K.
- Keep the signed 3.0.0 evaluator calculations and record schema intact. Reject invalid future supersessions before loading and recheck evidence across alternate plans.

## [4.0.0] — 2026-12-17

- Open the command center at the site root. The twin studio moves to `studio.html`. Existing scenario fragments still open in the studio.
- Review up to 12 releases on a shared dependency map. Import full inputs or verified journal copies and compare current and proposed evidence.
- Allocate engineering time under per-release and portfolio constraints. Compare coverage and failure reduction, lock releases, inspect the capacity curve and print an executive brief.
- Stress-test recovery and failure rate together. Rehearse detection, rollback and recovery against the modeled release limit.
- Run a portable command center from one offline HTML file or check release files in automation with a read-only CLI.
- Keep the 3.0.0 release evaluator and signed record format unchanged.

## [3.1.0] — 2026-12-14

- Open four synthetic exercises from one portable HTML file. The build checks the file against the source modules on every test run.
- Present the current release in four chapters. Preview alternatives, apply one explicitly or download a standalone, unsigned briefing with names omitted by default.
- Explore recovery time against the exact release limit, including uncertain exposure. Undo or redo edits within a review.
- Pin up to six plans, compare changes in inputs and evidence, and recheck each plan as observations expire. Retaining a plan on this browser is opt-in.
- Prioritize signed decisions by deadline and eligibility, search history, flag parallel revisions and export filtered actions as CSV.
- Preserve the 3.0.0 evaluator and signed packet format for reproducible replay.

## [3.0.0] — 2026-12-12

- Model Global Sign-in releases, compare rollout options, test assumptions against an error budget and inspect scoped rehearsal evidence.
- Preview service, policy, reliability and evidence imports. Sign a decision, verify and replay it offline, revisit the policy and print a linked brief.
- Group decisions by dependency, log paired review outcomes and compare historical estimates with a rollout-only baseline in Pilot lab.
- Align the 11 exercise missions across roles, charts and reports. Review proof by claim and plan safeguards against effort and delivery constraints.
- Move local signing keys to non-extractable browser storage. Add an optional authenticated team register with service signatures, aggregate metrics and constrained drafts.

## [2.5.0] — 2026-12-06

- Stage multiple safeguards, compare their combined effect on integrity, continuity, and coverage, then apply or discard the plan. Snapshot comparisons show which controls changed.
- Verify downloaded signed and digest-only JSON packets locally, including packets exported by earlier releases.
- Navigate directly to the twin, mission controls, posture analysis, or briefing. Packet actions share a menu, and rehearsal controls sit beside the timeline.
- Merge portfolio backups while retaining local snapshots and resolving profile name collisions. Restoring a backup preserves both the active profile and its unsaved settings. Earlier local storage formats migrate to a single workspace record.
- Cover the browser workflows in CI alongside the install-free Node suite.

## [2.4.0] — 2026-09-28

### Added
- Trust-graph redundancy score (0–100) from crown coverage and bridge edges.
- Bridge paths: edges whose removal strands an asset that could previously reach the crown jewel.
- Both appear on the continuity-fault panel, the printable board packet, and the markdown packet.
- Pure helpers `trustEdges`, `trustBridges`, and `redundancyScore`.

## [2.3.0] — 2026-09-28

### Added
- Continuity faults for the trust graph: single points of failure, assets stranded from the crown jewel, recovery-lane hop count, and the blast radius of the first non-crown cut vertex.
- Decision-panel **Continuity faults** list and the same facts on the printable board packet and markdown packet.
- Pure helpers `articulationPoints`, `crownReach`, `blastRadius`, and `faultSummary` in `src/score.js`.

## [2.2.0] — 2026-09-13

### Added
- UTC clock in the command bar.
- Operator watch list (weakest / hottest / isolated nodes) under the CSF panel.

## [2.1.0] — 2026-09-13

### Added
- Sector finder (`#missionSearch`, `/` key) filters the eleven missions by label, sector, code, or crown jewel.
- Packet signature status pill in the top bar after a local ECDSA sign.

## [2.0.0] — 2026-09-12

### Added
- **Command-center HUD.** Deep navy / phosphor mint / warning amber / trust cyan restyle, radar-grid background, glowing integrity ring, sector-chip missions, cinematic twin overlay. Honors `prefers-reduced-motion`.
- **Four critical-infrastructure missions:** Rail Net (`rail`, route interlocking authority), Power Grid (`grid`, islanding & black-start playbook), Aviation (`aviation`, flight-strip / clearance authority), Factory (`factory`, safety-rated stop / change authority).
- **NIST CSF 2.0 panel** (`csfFunctions`, `resilienceIndex`, `#csfPanel`) — six deterministic 0–100 function scores and a weighted resilience index.
- **Continuity playbook** (`playbookBeats`, `#playbookList`) — Detect → Contain → Recover → Attest → Brief, derived from timeline + safeguards. Recovery lane pulses toward the crown jewel.
- **WebCrypto packet signing** (`src/sign.js`) — local ECDSA P-256 device key, Sign button / `S` key, packet fields `signature`, `publicKey`, `alg: "ECDSA-P256-SHA256"`. Digest-only fallback when WebCrypto is missing. No network.
- D3FEND-inspired defensive chips: Network Isolation, Backup Restoration, Sensor Diversity, Out-of-band Command.
- Board markdown and print packets now include CSF scores and the playbook. CSV section order is unchanged (`policies`, `techniques`, `timeline`, `evidence`).

### Changed
- Package version `2.0.0`. Eleven scenarios. Integrity and continuity formulas are unchanged.

## [1.8.2] — 2026-09-09

### Fixed
- **Dialogs did not hold keyboard focus.** They are marked `role="dialog" aria-modal="true"`, but nothing trapped Tab: six presses from the close button landed on a control behind the dialog while it was still open. Tab and Shift+Tab now cycle within the open dialog.
- **Closing a dialog stranded focus on a hidden element.** Focus stayed on the now-hidden close button instead of returning to the control that opened the dialog, so the next Tab jumped somewhere arbitrary. Focus is restored to the opener.

## [1.8.1] — 2026-09-08

### Fixed
- **Stored XSS via restored snapshots.** Snapshot metrics are interpolated into `innerHTML` unescaped, and neither read path validated them: `loadSnapshotsFromStorage` accepted any array, and the portfolio import checked only `typeof snap.integrity === "number"` (never `continuity`). A snapshot whose `integrity` was a string of markup executed on load. localStorage is scoped to the origin, so every project published under the same GitHub Pages account shares this store. `src/sanitize.js` now coerces every restored snapshot at the boundary, catalog-backed fields are dropped unless this build has them, and the render sites go through `num()`. `validate.mjs` fails the build if a raw metric interpolation reappears.

## [1.8.0] — 2026-09-06

### Added
- **Shareable scenario links** (`src/share.js`). A rehearsal posture — mission, lens, horizon, pressures and safeguards — encodes to a short readable token (`1.caremesh.board.90.52-44-61.1101`) carried in the URL fragment, so it can be pasted into a ticket or a chat. The Share button copies the link, falling back to the address bar where the clipboard is unavailable, and a link pasted into an already-open tab is picked up too.
- `validate.mjs` fails the build if a scenario token does not round-trip.

### Changed
- The twin map no longer animates while the tab is hidden or when `prefers-reduced-motion` is set; it renders a single static frame that still repaints on state changes.
- Structural mission-graph validation: link endpoints must resolve, node coordinates must sit inside the canvas, weights must be in range.

### Fixed
- A link naming a missing node threw inside the animation frame and froze the twin map for the rest of the session.

## [1.7.0] — 2026-08-21

### Added
- Isolated nodes (`isolatedNodes` / `nodeDegrees`) on map telemetry — degree 0, catalog order.
- Dominant pressure (`dominantPressure`) under the horizon strip — highest of agent / supplier / data; ties keep that order.
- Continuity drop (`continuityDrop`) under integrity drop — continuity at 30d minus 180d.
- Worst control flip (`worstFlip`) highlighted in the Gaps table (smallest Δ integrity; first key on ties).

### Changed
- Package version `1.7.0`.

## [1.6.0] — 2026-08-21

### Added
- Hottest node (`hottestNode`) on map telemetry (highest `weight`; first node on ties).
- Horizon drop (`horizonDrop`) under the 30/90/180 strip — integrity at 30d minus 180d.
- Best control flip (`bestFlip`) highlighted in the Gaps table (largest Δ integrity; first key on ties).

### Changed
- Package version `1.6.0`.

## [1.5.0] — 2026-08-21

### Added
- Horizon strip (`horizonStrip`) under decision scores — 30d / 90d / 180d integrity without changing the selected horizon.
- Crown neighbors (`crownNeighbors`) on map telemetry (undirected links to the `type==="crown"` node).
- Board blurb (`boardBlurb`) under posture advice: crown jewel at integrity, watch the weakest node.

### Changed
- Package version `1.5.0`.

## [1.4.0] — 2026-08-21

### Added
- Control flip deltas (`controlDeltas`) and toolbar **Gaps** panel listing each safeguard key, would-be state, and Δ integrity.
- Weakest node (`weakestNode`) on map telemetry (lowest `weight`; first node on ties).
- Posture advice (`postureAdvice`) under the decision summary — at most three defensive bullets.

### Changed
- Package version `1.4.0`.

## [1.3.0] — 2026-08-21

### Added
- Pressure sweep helper (`pressureSweep`) and toolbar **Sweep** table for agent authority 0–100.
- Mission compare helper (`compareMissions`) and toolbar **Compare** selects scored at current sliders.
- Packet markdown (`packetMarkdown`) and toolbar **MD** download (title, scores, policies, timeline, evidence; no secrets).
- Keyboard help overlay (`?`, Escape closes). Rehearsal keys R / N / 0 plus `[` / `]`.
- Canvas node heatmap toggle (**Heat**) coloring twins by `node.weight` on a green/amber scale.

### Changed
- Package version `1.3.0`.

## [1.2.0] — 2026-08-21

### Added
- `src/score.js` — pure scoring and packet helpers (`clamp`, integrity/continuity/coverage, policy rows, CSV) so tests do not need the DOM.
- Water Grid (`watergrid`) municipal / civic water SCADA continuity mission: potable-water authority, operator approval, and offline chemical-dose packets.
- Tabletop rehearsal stepper: Rehearse / Next beat / Reset, active timeline highlight, clock follows the beat, `[` / `]` keys.
- Policy packet CSV export next to JSON (`section,item` for policies, techniques, timeline, evidence).
- GitHub Pages live URL: https://sebby1770.github.io/aegis-horizon/ plus `.nojekyll`.

### Changed
- Package version `1.2.0`.
- `app.js` imports scoring from `score.js`; numbers stay identical to 1.1.
- Validation and `tools/score.test.mjs` cover Water Grid, coverage monotonicity, integrity bounds, and CSV order.
