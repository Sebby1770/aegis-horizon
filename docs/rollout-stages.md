# Rehearse a staged rollout

Choose [Rollout stages](../index.html#stages) for one current or proposed release. The two bars at each percentage compare a shared service with an isolated cohort. Each stage tests a separate fault at the chosen recovery time. Adding the bars would double-count hypothetical faults.

## Reproduce a boundary

1. On the current Global Sign-in exercise, a 5% rollout exposes 40% of traffic through shared sessions. The model gives 120,000 failed requests against a limit of 45,000. Even the 0.01% shared stage misses that limit.
2. Choose **Try isolation**. The same 5% cohort now models 15,000 failures. Choose **Last fit** to reach 15% and exactly 45,000. **First breach** tests 15.01%, with 45,030 failures.
3. Set **Budget reserve** to 20%. The target drops to 36,000, leaving 9,000 in reserve. The isolated maximum falls to 12%. Test a custom stage of 12.5%. Its 37,500 failures fit the release limit but use some reserve.
4. Switch to **Proposed** for the default five-minute recovery target. At zero reserve, the largest shared cohort is 10% and the isolated maximum is 45%. The shorter recovery target still needs proof.

## Read the comparison

- Choose the rollout strategy to control the right-hand numbers, boundary buttons and playback. Select a bar or use the slider and arrow keys. Play advances through the displayed stages and stops at the first tested breach. Starting from a breach or the final stage restarts at the first displayed stage. A custom percentage replaces the previous extra point when tested.
- The target is the release limit times the unreserved fraction, rounded down to whole requests. A positive target is required. Binary search checks 0.01 percentage point increments from 0.01% through 100%, using the same upward failure rounding as Release review. **None** means no stage on that grid fits. Custom points accept up to six decimal places.
- **Pinned** holds the original overlap constant where possible. For rollout R and shared traffic S, overlap must lie between max(0, R + S − 100) and min(R, S). The model clamps the assumption to those bounds. **Unknown** shows the entire feasible exposure range from max(R, S) to min(100, R + S). The striped band represents uncertainty. The upper estimate determines fit. An originally unknown intersection cannot be pinned.
- Isolation assumes only the chosen cohort is exposed. This is a rehearsal assumption. Feasibility, effort, evidence and approval still require separate review. Deferred releases have no active ramp.

## Hand off a case

**Review this stage** opens a separate working copy. A change in strategy, cohort or applicable overlap removes observations from that copy. An unchanged stage retains its original proof and expiry. A changed 100% stage becomes a full launch. The original release and policy allocation stay intact. The reserve is local to the rehearsal.

**Save report** exports unsigned JSON with the evaluation time, traffic percentages, reserve, numerical limits, stage estimates and recovery time. It excludes service names, identifiers and observations. Aggregates can still be sensitive. The [portable exercise](../examples/command-center.html#stages) offers a separate download of the full synthetic scenario for manual review. No stage is deployed.
