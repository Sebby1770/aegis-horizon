import { MAX_RELEASES, validateFleet } from "./fleet-model.js";
import { evaluateScenario } from "./release-model.js";
import { button, element, modes, now, num, range, table, verdicts } from "./review-view.js";

// Keep a clean baseline per row through reordering. The editor owns no evidence.
// Even switching back to the same build cannot promote a duplicate's observations.
export function newRelease(synthetic = false) {
  return { original: null, input: {
    version: 1, synthetic, service: "", build: "", environment: "", owner: "", mode: "",
    rpm: null, rolloutPct: null, sharedPct: null, overlapPct: null, failurePct: null,
    recoveryMin: null, capacityDays: null,
    window: { start: "", end: "", requests: null, spent: null, sloPct: null },
    policy: { owner: "", version: "", allocationPct: null },
    sources: { traffic: "", scope: "", failure: "", recovery: "", budget: "" },
    dependencies: [], evidence: []
  } };
}

export function editRelease(scenario) {
  return { original: scenario, input: structuredClone(scenario) };
}

export function duplicateRelease({ input }) {
  return { original: null, input: structuredClone({ ...input, build: "", evidence: [] }) };
}

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const scopeKeys = ["service", "environment", "build", "mode", "rolloutPct", "sharedPct", "overlapPct", "dependencies"];

export function releasePreview({ original, input }, asOf) {
  const scenario = structuredClone(input);
  if (original && original.synthetic !== input.synthetic) throw new Error("A release cannot change exercise type.");
  const retain = original && scopeKeys.every(key => same(input[key], original[key])) &&
    input.sources.scope === original.sources.scope && input.sources.recovery === original.sources.recovery;
  scenario.evidence = retain ? structuredClone(original.evidence) : [];
  const removed = (original?.evidence.length ?? 0) - scenario.evidence.length;
  return { scenario, removed, result: evaluateScenario(scenario, asOf) };
}

export function portfolioPreview(rows, asOf) {
  const entries = rows.map(row => releasePreview(row, asOf));
  const scenarios = entries.map(row => row.scenario);
  validateFleet(scenarios, asOf);
  return {
    scenarios, entries,
    eligible: entries.filter(row => row.result.status === "eligible").length,
    impact: entries.reduce((sum, row) => sum + row.result.impact, 0),
    removed: entries.reduce((sum, row) => sum + row.removed, 0)
  };
}

const sections = [
  ["Release", "Identify the release and the traffic affected by a fault.", [
    ["service", "Service"], ["build", "Build"], ["environment", "Environment"], ["owner", "Release owner"],
    ["mode", "Rollout mode", modes], ["capacityDays", "Engineer-days available", "number"],
    ["rpm", "Requests per minute", "number"], ["failurePct", "Fault failure rate (%)", "number"],
    ["recoveryMin", "Recovery (min)", "number"], ["rolloutPct", "Rollout traffic (%)", "number"],
    ["sharedPct", "Shared traffic (%)", "number"], ["overlapPct", "Overlap (%)", "number", "Unknown if blank"]
  ]],
  ["Budget", "Enter the completed traffic window, the service objective and its allocation policy. All times are UTC.", [
    ["window.start", "Window start (UTC)", "date"], ["window.end", "Window end (UTC)", "date"],
    ["window.sloPct", "Service objective (%)", "number"],
    ["window.requests", "Eligible requests", "number"], ["window.spent", "Failed requests", "number"],
    ["policy.allocationPct", "Remaining budget allocated (%)", "number"],
    ["policy.version", "Policy version"], ["policy.owner", "Policy owner"],
    ["policy.effectiveAt", "Effective from (optional)", "date"], ["policy.expiresAt", "Expires (optional)", "date"]
  ]],
  ["Sources", "Describe the source of each input. Source labels provide context. Owner review still requires scoped evidence.", [
    ["sources.traffic", "Traffic source"], ["sources.scope", "Exposure source"],
    ["sources.failure", "Failure rate source"], ["sources.recovery", "Recovery source"],
    ["sources.budget", "Budget policy source"]
  ]],
  ["Upstreams", "Record a dependency for each direct or shared path. Scheduling uses every active dependency. Leave empty if none are known.", []]
];
const upstreamFields = [
  ["from", "From service or cohort"], ["to", "Depends on"], ["source", "Dependency source"],
  ["required", "Required", { true: "Yes", false: "No" }], ["shared", "Shared", { true: "Yes", false: "No" }],
  ["fallbackPct", "Fallback capacity (%)", "number"]
];

function box(cls, ...children) {
  const node = element("div", null, cls);
  node.append(...children);
  return node;
}

function control(row, [path, name, kind, placeholder], update, prefix = "") {
  const [parent, child] = path.split(".");
  const target = child ? row[parent] : row, key = child ?? parent;
  const select = typeof kind === "object";
  const input = element(select ? "select" : "input");
  input.id = "pe-" + prefix + path.replace(".", "-");
  input.autocomplete = "off";
  const optional = ["overlapPct", "effectiveAt", "expiresAt"].includes(key);
  input.required = !optional;
  if (select) {
    input.append(new Option("Choose…", ""));
    for (const [value, text] of Object.entries(kind)) input.append(new Option(text, value));
  } else if (kind === "date") {
    input.type = "datetime-local";
    input.step = "any";
  } else if (kind === "number") {
    input.type = "number";
    input.min = ["requests", "rpm", "recoveryMin"].includes(key) ? "0.000001" : "0";
    input.step = ["requests", "spent"].includes(key) ? "1" : "any";
    if (key === "requests") input.min = "1";
    if (key.endsWith("Pct")) input.max = "100";
    if (placeholder) input.placeholder = placeholder;
  } else {
    input.maxLength = !prefix && !child ? 180 : 240;
  }
  const current = target[key];
  input.value = kind === "date" && current ? new Date(current).toISOString().slice(0, -1) : current ?? "";
  input.addEventListener(select ? "change" : "input", () => {
    const value = input.value;
    if (kind === "date") {
      if (value) target[key] = value + (value.length === 16 ? ":00Z" : "Z");
      else if (optional && !input.validity.badInput) delete target[key];
      else target[key] = "";
    } else if (kind === "number") {
      target[key] = !value && !input.validity.badInput ? null : input.valueAsNumber;
    } else if (["required", "shared"].includes(key)) {
      target[key] = value === "" ? null : value === "true";
    } else target[key] = value;
    update();
  });
  const label = element("label", name);
  label.append(input);
  return label;
}

function firstProblem(row, result) {
  const input = row.input;
  for (const [page, [, , fields]] of sections.entries()) {
    for (const [path] of fields) {
      if (["overlapPct", "policy.effectiveAt", "policy.expiresAt"].includes(path)) continue;
      const value = path.split(".").reduce((target, key) => target[key], input);
      if (value == null || (typeof value === "string" && !value.trim())) return { page, path };
    }
  }
  const reason = result.issues[0] ?? "";
  const page = /dependenc/i.test(reason) ? 3 : /source/i.test(reason) ? 2 :
    /policy|window|count|objective/i.test(reason) ? 1 : 0;
  return { page };
}

export function createEditor(dialog, onReplace) {
  const kind = element("span", "", "eyebrow");
  const list = box("pe-list");
  const picker = element("select");
  picker.setAttribute("aria-label", "Select draft release");
  picker.onchange = () => select(Number(picker.value));
  const add = button("Add release", () => {
    rows.push(newRelease(rows[0].input.synthetic));
    select(rows.length - 1);
  });
  const fresh = button("New operational portfolio", () => {
    if (!dirty()) return startOperational();
    confirmDiscard("Replace this draft with an empty operational portfolio?", "Start fresh", startOperational);
  }, "quiet");
  function startOperational() {
    rows = [newRelease()];
    select(0);
  }
  const undo = button("Reset draft", start, "quiet");
  const exit = button("Discard draft", () => dialog.close(), "quiet");
  const step = button("Review changes", review, "primary");
  const next = button("Next section", () => showPage(page + 1));
  const back = button("Back to editing", () => select(index, page));
  const output = box("pe-impact");
  output.setAttribute("aria-live", "polite");
  const error = element("p", "", "pe-error");
  error.setAttribute("role", "alert");
  const status = element("span", "", "pe-status");
  const moveUp = button("Move earlier", () => move(-1), "quiet");
  const moveDown = button("Move later", () => move(1), "quiet");
  const duplicate = button("Duplicate", () => {
    rows.splice(index + 1, 0, duplicateRelease(rows[index]));
    select(index + 1);
  });
  const remove = button("Remove", () => {
    rows.splice(index, 1);
    select(Math.min(index, rows.length - 1));
  }, "quiet danger");
  const tabs = box("pe-tabs", ...sections.map(([label], i) => button(label, () => showPage(i))));
  const pane = box("pe-pane");
  const form = box("pe-form", box("pe-toolbar", status, moveUp, moveDown, duplicate, remove), tabs, pane, output);
  const preview = box("pe-preview");
  const body = box("pe-body", box("pe-rail", picker, list, add), form);
  const footer = box("pe-footer", exit, box("pe-flex", back, next, step));
  const header = box("pe-head", box("pe-heading", kind, element("h2", "Portfolio editor")), box("pe-flex", fresh, undo));
  const discard = box("pe-discard");
  function confirmDiscard(question, action, proceed) {
    const keep = button("Keep editing", () => { discard.hidden = true; step.focus(); });
    discard.replaceChildren(element("strong", question), keep, button(action, proceed, "danger"));
    discard.hidden = false;
    keep.focus();
  }
  discard.hidden = true;
  dialog.replaceChildren(header, body, preview, error, discard, footer);
  let rows, initial, index, page;
  function dirty() {
    return rows.length !== initial.length || rows.some((row, i) => row.original !== initial[i] ||
      !same(row.input, row.original));
  }
  dialog.addEventListener("cancel", event => {
    if (!dirty()) return;
    event.preventDefault();
    if (discard.hidden) confirmDiscard("Discard your unapplied edits?", "Discard changes", () => dialog.close());
    else { discard.hidden = true; step.focus(); }
  });
  dialog.addEventListener("close", () => {
    if (dialog.open) return;
    rows = initial = [];
    for (const node of [pane, list, picker, preview, output]) node.replaceChildren();
  });
  function start() {
    rows = initial.map(editRelease);
    select(0);
  }
  function move(offset) {
    const target = index + offset;
    [rows[index], rows[target]] = [rows[target], rows[index]];
    select(target, page);
  }
  function select(i, section = 0) {
    index = i;
    preview.hidden = back.hidden = discard.hidden = true;
    body.hidden = fresh.hidden = undo.hidden = false;
    step.textContent = "Review changes";
    kind.textContent = rows[0].input.synthetic ? "Synthetic exercise · Draft" : "Operational inputs · Draft";
    list.replaceChildren();
    picker.replaceChildren();
    rows.forEach((row, n) => {
      const pick = button("", () => select(n));
      pick.append(element("strong"), element("small"));
      pick.setAttribute("aria-pressed", String(n === index));
      list.append(pick);
      picker.append(new Option());
      writeName(n);
    });
    picker.value = String(index);
    list.children[index].scrollIntoView({ block: "nearest" });
    status.textContent = "Release " + (index + 1) + " of " + rows.length;
    moveUp.disabled = index === 0;
    moveDown.disabled = index === rows.length - 1;
    remove.disabled = rows.length === 1;
    duplicate.disabled = add.disabled = rows.length >= MAX_RELEASES;
    showPage(section);
  }
  function writeName(n) {
    const { service, build, environment } = rows[n].input;
    const identity = [build || "Build required", environment].filter(Boolean).join(" · ");
    const label = service || "Untitled release";
    const option = picker.options[n];
    option.textContent = (n + 1) + ". " + label + " · " + identity;
    option.value = String(n);
    list.children[n].firstChild.textContent = label;
    list.children[n].lastChild.textContent = identity;
  }
  function update() {
    error.textContent = "";
    discard.hidden = true;
    writeName(index);
    const { result, removed } = releasePreview(rows[index], now());
    const changed = dirty();
    step.disabled = undo.disabled = !changed;
    output.dataset.tone = result.status;
    if (result.issues.length) {
      output.replaceChildren(element("strong", "Finish this release"), element("small", result.issues[0]));
      return;
    }
    const count = result.evidence.filter(e => e.status === "current").length;
    output.replaceChildren(
      box("pe-heading", element("small", "Modeled failed requests"), element("strong", range(result.impactMin, result.impact) +
        " / " + num(result.cap) + " limit")),
      box("pe-heading", element("strong", verdicts[result.status]), element("small", removed ?
        removed + " original observations will be excluded after this scope change." :
        count + " current observations. " + (result.reasons[0] || "Owner decision required."))));
  }
  function showPage(i) {
    page = i;
    const row = rows[index].input;
    const [, help, fields] = sections[i];
    [...tabs.children].forEach((tab, j) => tab.setAttribute("aria-pressed", String(i === j)));
    next.hidden = i === sections.length - 1;
    pane.replaceChildren(element("p", help, "sub"));
    if (i === 3) {
      row.dependencies.forEach((edge, n) => {
        pane.append(box("pe-edge", box("pe-toolbar", element("strong", "Path " + (n + 1)),
          button("Remove path", () => { row.dependencies.splice(n, 1); showPage(3); }, "quiet danger")),
          box("pe-fields", ...upstreamFields.map(field => control(edge, field, update, n + "-")))));
      });
      const append = button("Add dependency", () => {
        row.dependencies.push({ from: row.service, to: "", required: null, shared: null, source: "", fallbackPct: null });
        showPage(3);
        pane.querySelectorAll(".pe-edge input[id$='-to']")[row.dependencies.length - 1].focus();
      });
      append.disabled = row.dependencies.length >= 200;
      pane.append(append);
    } else {
      pane.append(box("pe-fields", ...fields.map(field => control(row, field, update))));
      if (i === 2) {
        pane.append(button("Use traffic source for empty references", () => {
          if (!row.sources.traffic.trim()) { error.textContent = "Enter a traffic source first."; return; }
          for (const key of Object.keys(row.sources)) if (!row.sources[key].trim()) row.sources[key] = row.sources.traffic;
          showPage(2);
        }, "quiet"));
      }
    }
    form.scrollTop = 0;
    update();
  }
  function review() {
    discard.hidden = true;
    if (!preview.hidden) {
      try {
        onReplace(portfolioPreview(rows, now()).scenarios);
        dialog.close();
      } catch (e) {
        error.textContent = e.message;
      }
      return;
    }
    let summary;
    const time = now();
    try {
      summary = portfolioPreview(rows, time);
    } catch (e) {
      const failed = rows.findIndex(row => releasePreview(row, time).result.issues.length);
      if (failed >= 0) {
        const { result } = releasePreview(rows[failed], time);
        const { page: section, path } = firstProblem(rows[failed], result);
        select(failed, section);
        const input = path && pane.querySelector("#pe-" + path.replace(".", "-"));
        (input || pane.querySelector(":invalid") || pane.querySelector("input"))?.focus();
      }
      error.textContent = e.message;
      return;
    }
    const lines = summary.entries.map(({ scenario, removed, result }, i) => {
      const row = rows[i];
      const label = !row.original ? "New" : !same(row.input, row.original) ? "Edited" :
        initial[i] !== row.original ? "Moved" : "Unchanged";
      const before = row.original && evaluateScenario(row.original, time);
      return [box("pe-heading", element("strong", scenario.service), element("small", scenario.build + " · " + scenario.environment + " · " + label), element("small", scenario.owner)),
        modes[scenario.mode], before ? num(before.impact) : "—", num(result.impact), num(result.cap),
        box("pe-heading", element("strong", verdicts[result.status]),
          element("small", removed ? removed + " observations excluded" : result.reasons[0] || "Confirm stop conditions"))];
    });
    const deleted = initial.filter(s => !rows.some(row => row.original === s));
    preview.replaceChildren(element("h3", "Review changes"),
      element("p", "Applying replaces the current portfolio in this tab and resets planning settings and comparisons. Signed decisions stay unchanged.", "sub"),
      box("pe-metrics", ...[[rows.length, "Releases"], [num(summary.impact), "Modeled failures"], [summary.eligible, "Eligible for review"]]
        .map(([value, title]) => box("pe-heading", element("small", title), element("strong", value)))),
      table(["Release", "Mode", "Before", "Draft", "Limit", "Decision"], lines));
    if (deleted.length) preview.append(element("p", "Removed from this tab · " +
      deleted.map(s => s.service + " / " + s.build + " / " + s.environment).join(", "), "warn"));
    if (summary.removed) preview.append(element("p", "Changed scope excludes " + summary.removed +
      " observations. Collect evidence for the new scope before proceeding.", "warn"));
    body.hidden = next.hidden = fresh.hidden = undo.hidden = true;
    back.hidden = preview.hidden = false;
    preview.scrollTop = 0;
    step.textContent = "Apply portfolio";
    back.focus();
  }
  return {
    open(plan) {
      initial = plan.rows.map(row => row.scenario);
      start();
      dialog.showModal();
    }
  };
}
