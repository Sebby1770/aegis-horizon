# Share a portfolio decision report

In [Release command](../index.html), compare two plans, then choose **Export → Save decision report**. The [portable exercise](../examples/command-center.html) has a **Report** button. Open `aegis-decision-report.html` in a browser to read it offline or print it to PDF. It contains no scripts, external resources or links back to the workspace.

## Read the trade-off

The headline compares plan A with current releases. The allocation chart includes plan B using its own budget, priorities and locks. The six-service exercise starts with 508,000 modeled failures. Plan A uses eight engineer-days to bring that to 180,000. Plan B would use the same effort and make R01 and R05 eligible for review at the cost of another 175,000 modeled failures relative to A.

The first rehearsal compares the two plans under the stress point carried into **Compare plans**. With no selected stress point it uses 20% more traffic and 10% longer recovery. The default exercise puts R01 at 52,800 failures against its limit of 45,000. If the default test exceeds the common model bounds, the report explains why the comparison is unavailable. Stress changes numerical estimates only.

The second rehearsal uses plan A and the [incident drill](incident-room.md) with two minutes to detection and up to two response teams. Each rehearsal has its own scale. Do not add these totals together. The incident drill assumes simultaneous faults, while allocation and stress totals sum separate fault scenarios.

## Follow up safely

- Release references R01 through R12 use portfolio order at export time. The owner table lists both interventions, A’s base and stressed estimates, its failure limit and the first action to take. Check every hold in the application before proceeding.
- The default export omits names and source material. **Include services, builds, environments and owners** includes those four fields for one download. Exact counts, evaluation time, references, modeled limits and actions can still reveal sensitive information in either file. Inspect it before sharing.
- This is an unsigned snapshot. It cannot refresh evidence, authorize deployment, restore a session or replace a signed review. Use **Save planning session** to resume work.
