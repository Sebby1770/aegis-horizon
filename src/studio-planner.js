import { controlMask, defaultConstraints, enumeratePlans } from "./safeguard-plans.js";
import { CONTROL_KEYS } from "./sanitize.js";

/** The planner owns draft controls and policy inputs until the operator applies a choice. */
export function createStudioPlanner(dialog, escapeHtml) {
  const settings = dialog.querySelector("#planLimits");
  const alternativeList = dialog.querySelector("#planChoices");
  const summary = dialog.querySelector("#planSummary");
  const result = dialog.querySelector("#planFeasibility");
  const apply = dialog.querySelector("#applyPlan");
  let choices = [];

  function initialize(labels, mission) {
    const defaults = defaultConstraints();
    dialog.querySelectorAll("details").forEach(section => { section.open = false; });
    const config = settings.elements;
    config.capacity.value = defaults.capacity;
    config.deadline.value = defaults.deadline;
    const claims = mission.evidence.map(item => `<option>${escapeHtml(item)}</option>`).join("");
    settings.querySelector("#costEditor").innerHTML = CONTROL_KEYS.map(key => {
      const item = defaults.costs[key];
      const options = CONTROL_KEYS.filter(k => k !== key).map(k =>
        `<option value="${k}">${escapeHtml(labels[k])}</option>`).join("");
      return `<fieldset data-policy="${key}">
        <legend>${escapeHtml(labels[key])}</legend>
        <div class="policy-fields">
          <label>Engineer-days<input type="number" name="effort" min="0" max="3650" value="${item.effort}"></label>
          <label>Calendar days<input type="number" name="lead" min="0" max="3650" value="${item.lead}"></label>
          <label>Team<input name="team" maxlength="60" value="${item.team}"></label>
          <label>Estimate source<input name="source" maxlength="120" value="${item.source}"></label>
          <label>Requires<select name="requires"><option value="">None</option>${options}</select></label>
          <label>Incompatible with<select name="excludes"><option value="">None</option>${options}</select></label>
          <label>Current proof<select name="claim"><option value="">Optional</option>${claims}</select></label>
          <label class="required-control"><input type="checkbox" name="required"> Mandatory</label>
        </div>
      </fieldset>`;
    }).join("");
  }

  function readConstraints() {
    const costs = {};
    for (const field of settings.querySelectorAll("[data-policy]")) {
      const values = field.elements;
      costs[field.dataset.policy] = {
        effort: values.effort.valueAsNumber, lead: values.lead.valueAsNumber,
        team: values.team.value, source: values.source.value, required: values.required.checked,
        requires: values.requires.value, excludes: values.excludes.value, claim: values.claim.value
      };
    }
    return { capacity: settings.elements.capacity.valueAsNumber, deadline: settings.elements.deadline.valueAsNumber, costs };
  }

  function resources(row) {
    if (row.effort == null) return "Estimate unknown";
    const effort = row.effort === 1 ? "1 engineer-day" : `${row.effort} engineer-days`;
    const lead = row.lead === 1 ? "1 calendar day" : `${row.lead} calendar days`;
    return `${effort} · ${lead}`;
  }

  function refresh(controls, args) {
    const evaluation = enumeratePlans(readConstraints(), ...args);
    choices = evaluation.choices;
    const selected = choices[controlMask(controls)];
    const valid = selected && !selected.reasons.length;
    apply.disabled = !valid || selected.mask === controlMask(args[0].controls);
    result.dataset.valid = String(Boolean(valid));
    result.textContent = evaluation.error || [
      resources(selected), ...selected.teams, ...selected.reasons
    ].join(" · ");
    summary.textContent = evaluation.error ? "Check constraints" : evaluation.frontier.length
      ? `${evaluation.frontier.length} efficient of ${choices.length} plans` : "No feasible plan";
    const rank = row => row.reasons.length ? 2 : row.dominatedBy === undefined ? 0 : 1;
    const sorted = [...choices].sort((a, b) => rank(a) - rank(b) || a.effort - b.effort);
    alternativeList.innerHTML = sorted.map(row => {
      const better = choices[row.dominatedBy];
      const reason = row.reasons.join(" · ") || (better ? `Outperformed by ${better.label}` : "Efficient");
      return `<li><div>
        <strong>${escapeHtml(row.label)}</strong>
        <small>Integrity ${row.integrity}% · Continuity ${row.continuity}% · Coverage ${row.coverage}%</small>
        <small>${resources(row)}</small>
        <small class="${rank(row) === 0 ? "delta-up" : ""}">${escapeHtml(reason)}</small>
      </div>${row.reasons.length ? "" : `<button type="button" class="icon-button is-wide" data-stage="${row.mask}"
        aria-label="Stage ${escapeHtml(row.label)}">${selected.mask === row.mask ? "Staged" : "Stage"}</button>`}</li>`;
    }).join("");
  }

  function bind(rerender) {
    settings.addEventListener("input", rerender);
    settings.addEventListener("submit", event => event.preventDefault());
    alternativeList.addEventListener("click", event => {
      const button = event.target.closest("[data-stage]");
      if (!button) return;
      const row = choices[Number(button.dataset.stage)];
      dialog.querySelectorAll("[data-plan-control]").forEach(input => {
        input.checked = row.controls[input.dataset.planControl];
      });
      rerender();
      dialog.querySelector("[data-plan-control]").focus();
    });
  }

  return { initialize, refresh, bind };
}
