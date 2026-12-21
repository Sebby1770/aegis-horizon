# Turn evidence gaps into an owner worklist

Open **Evidence desk** in [Release command](../index.html#evidence) or the [offline exercise](../examples/command-center.html#evidence). The outlook checks the current or proposed releases against the same evaluator used in Release review. It uses UTC checkpoints and counts releases independently.

## Run the six-service exercise

1. On **Current**, three releases are eligible for owner review. Mobile orders is the only hold that fresh proof alone could resolve. Global Sign-in and Card payments exceed their failure limits.
2. Choose **Proposed** under the default eight-day plan. Global Sign-in now assumes five minutes to recover. Its recorded rehearsal still took 15 minutes. Select the row to inspect its exposure and recovery targets.
3. Check **Test** on Global Sign-in to see how one successful renewal could move the eligible count from three to four. **Test all renewals** also includes Catalog search and Mobile orders. Six could qualify if every team meets and documents the targets and the other checks continue to pass.
4. Pick **First expiry**. The original supporting observations expire 23 hours after the exercise starts. With the same proposed inputs, zero releases qualify at that checkpoint. Select **+48h** to see why new rehearsals alone would then be insufficient. Every traffic window would need an update.
5. Return to **Now**, filter by owner and choose **Download CSV** to prepare the action list. Use **Open in Release review** to inspect the case at the time of handoff. The offline exercise offers a scenario download instead.

## Interpret the outlook

- **Eligible** means all evaluation checks pass at that checkpoint. The owner must still decide whether to release. The desk shows the next time a supporting claim, applicable policy or traffic aggregate needs attention.
- **Proof only** means missing, expired, conflicting, rejected, out-of-scope or insufficient observations are the only blockers. For a renewal to count in reality, the team must resolve conflicting records and provide reviewed evidence for the same build, environment and rollout within the modeled exposure and recovery targets.
- **Other holds** require another action, such as reducing modeled failures, confirming cohort overlap, restoring the reliability source, refreshing traffic or renewing the policy. They may also have evidence gaps.
- **Deferred** changes are excluded from the renewal simulation.

The desk checks each checkpoint against unchanged assumptions. It ignores future-dated reviews as proof. A future review for the same service, build, environment, rollout and exercise type can replace or contradict a current observation. At its review time, the projection withholds the affected claim and puts the release on hold for a fresh check. This applies even when the pending result would support the target or expire before the selected checkpoint. Reopen Release review to evaluate the actual evidence when the check is due. If multiple current observations support the same claim, the last supporting expiry sets its deadline. An observation or policy stops applying at its expiry. A traffic window remains fresh for exactly 24 hours and becomes stale immediately afterward. An eligible release’s earliest distinct deadline appears as **First expiry** or **First check** when a future review comes due.

The simulation counts only selected proof-only holds and assumes all of their missing claims can be verified. It never generates observations, grants approval or changes a release. The queue filters affect the visible worklist and the CSV. **Test all renewals** applies to the full portfolio. Changing checkpoints or switching between current and proposed inputs resets the simulation.

## Share the right records

The unsigned CSV contains the visible releases, owners, plans, targets, evidence status and next actions. It records the evaluation and checkpoint timestamps and labels future projections. It excludes simulated results and raw observations. Review names and identifiers before sharing it.

The release handoff carries the selected scenario with its actual evidence. A future checkpoint or renewal selection cannot change those inputs. Refer to the [data flow guide](data-flow.md#portfolio-and-release-handoff) for handling the exported files.
