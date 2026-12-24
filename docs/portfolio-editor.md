# Build a portfolio from a browser

Choose **Edit portfolio** in Release command. This editor is part of the full browser workspace. It works on a private draft of the current release inputs, separate from the proposed allocation. Changes stay in memory until you apply the draft. Use **Export** first if you want a file you can restore later.

## Start an operational portfolio

Choose **New operational portfolio** for a blank release. This replaces the draft only. It never converts the synthetic exercise to real inputs. All releases in a portfolio share the same origin.

1. **Release** identifies the service, build, environment, owner and rollout mode. Supply the available engineer-days, requests per minute, conditional failure rate, recovery minutes and cohort percentages. Use zero for a known zero overlap. Leave overlap blank when unknown. The shared rollout uses an exposure range in that case.
2. **Budget** records eligible and failed requests over a completed window, the service objective, policy owner, version and allocation. Enter times in UTC even when the browser displays local date formatting. The policy allocation is a percentage of the remaining error budget. Policy start and expiry dates are optional.
3. **Sources** records where the five inputs came from. Reuse the traffic reference for empty fields only if the same report documents those assumptions. Source labels cannot establish proof.
4. **Upstreams** lets you add each dependency path with its endpoints, source, fallback percentage and whether it is shared or required. An empty list means no paths are recorded. Confirm dependencies before using the suggested review schedule.
5. Choose **Review changes**. Check the release list, modeled failures, limits, evidence exclusions and owners’ review status. **Back to editing** retains your work. **Apply portfolio** replaces the tab's portfolio, resets the planner and comparison, and returns to Overview.

New operational releases have no observations. They stay on hold until the required evidence and policy checks pass. To supply observations, open the release in [Release review](release-review.md), review the relevant observation and policy files, then bring the updated inputs back via **Load portfolio**.

## Edit an existing portfolio

Use the list or the mobile picker to switch releases. **Duplicate** copies assumptions into a new entry. It clears the build and observations. Verify metrics, paths and references before reusing them. Each combination of service, build and environment must be unique. A portfolio contains one to twelve releases. **Move earlier** and **Move later** change the order used in the list-order incident rehearsal. **Remove** only removes the selected release from the draft.

Changing the service, environment, build, rollout mode, traffic cohorts, overlap, dependency paths, exposure source or recovery source excludes the existing observations from the changed copy. Reverting those edits before applying restores the original scope. Other edits, including shorter recovery targets, are evaluated against the original observations. A faster target cannot improve a recorded rehearsal. The editor keeps the imported policy dates, connector state and all untouched fields.

**Reset draft** restores the portfolio as it was when opened. **Discard draft** closes it without applying. Escape prompts before dropping edits. Nothing here changes a signed decision, submits an approval or triggers a deployment. Save the applied inputs with **Export → Current inputs** to retain a copy. An exported file contains full release details, references and evidence.
