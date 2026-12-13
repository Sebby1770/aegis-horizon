import { MODEL_VERSION, evaluateScenario, timestamp } from "./release-model.js";
import { button, download, element, modes, now, num, pct, range, readFile, table, verdicts, when } from "./review-view.js";

const STORAGE = "aegis-scenario-comparisons-v1";
const MAX_PINS = 6;
const MAX_NAME = 48;
const PRIVACY = "Anyone with access to this copy can read the full inputs, sources, evidence and reviewer names.";

export function comparisonFile(plans) {
  return { kind: "aegis-scenario-comparison", version: 1, model: MODEL_VERSION, plans };
}

function exactKeys(object, keys) {
  return object && typeof object === "object" && !Array.isArray(object) &&
    Object.keys(object).length === keys.length && keys.every(key => Object.hasOwn(object, key));
}

// Only the original inputs travel. Replay the same model at both instants,
// never accept a caller's decision, score, signature or storage preference.
export function readComparisons(file, asOf) {
  if (!exactKeys(file, ["kind", "version", "model", "plans"]) || file.kind !== "aegis-scenario-comparison" ||
      file.version !== 1 || file.model !== MODEL_VERSION || !timestamp(asOf)) {
    throw new Error("Expected a version 1 comparison file for model " + MODEL_VERSION + ".");
  }
  if (!Array.isArray(file.plans) || !file.plans.length || file.plans.length > MAX_PINS) {
    throw new Error("Keep between 1 and " + MAX_PINS + " comparisons. Delete a pin to make room.");
  }
  const names = new Set();
  for (const plan of file.plans) {
    if (!exactKeys(plan, ["name", "pinnedAt", "scenario"])) throw new Error("Invalid comparison fields.");
    const { name, pinnedAt, scenario } = plan;
    if (typeof name !== "string" || !name || name.length > MAX_NAME || name.trim() !== name ||
        /[\p{Cc}\p{Bidi_Control}\p{Zl}\p{Zp}]/u.test(name) || !/[\p{L}\p{N}\p{P}\p{S}]/u.test(name)) {
      throw new Error("Use a name with 1 to " + MAX_NAME + " visible characters.");
    }
    const key = name.normalize("NFKC").toLowerCase().replace(/\p{Cf}/gu, "").replace(/\s+/g, " ");
    if (names.has(key)) throw new Error("A pin named “" + name + "” already exists. Choose a different name.");
    names.add(key);
    if (!timestamp(pinnedAt) || Date.parse(pinnedAt) > Date.parse(asOf)) {
      throw new Error("The pin time must be a valid timestamp in the past or present.");
    }
    for (const time of [pinnedAt, asOf]) {
      const result = evaluateScenario(scenario, time);
      if (result.issues.length) throw new Error(name + " — " + result.issues[0]);
    }
  }
  // Keep every accepted set exportable through the same bounded file reader.
  if (new TextEncoder().encode(JSON.stringify(file, null, 2)).length > 2_000_000) {
    throw new Error("Comparisons exceed 2 MB. Keep fewer pins.");
  }
  return structuredClone(file.plans);
}

const labels = {
  synthetic: "Data type", service: "Service", build: "Build", environment: "Environment",
  owner: "Owner", mode: "Option", rpm: "Requests / min", rolloutPct: "Rollout", sharedPct: "Shared traffic",
  overlapPct: "Overlap", failurePct: "Failure rate", recoveryMin: "Recovery (min)", capacityDays: "Engineer-days",
  connectorError: "Source unavailable", requests: "Requests", spent: "Failures", sloPct: "Objective",
  allocationPct: "Allocation", effectiveAt: "Effective", expiresAt: "Expiry", reviewedAt: "Reviewed",
  observedAt: "Observed", fallbackPct: "Fallback"
};

function display(key, value) {
  if (value === undefined) return "—";
  if (value === null) return "Unknown";
  if (key === "mode") return modes[value];
  if (key === "synthetic") return value ? "Synthetic" : "Imported";
  if (typeof value === "boolean") return value ? "Yes" : "No";
  if (typeof value === "number") return key.endsWith("Pct") ? pct(value) : num(value);
  return value;
}

// Match evidence by identity and dependencies by directed edge. Array order
// is incidental, and a replacement with the same row count is still a change.
function changedInputs(current, pinned) {
  const rows = [];
  function fields(label, left, right) {
    for (const key of new Set([...Object.keys(left), ...Object.keys(right)])) {
      if (Object.is(left[key], right[key])) continue;
      const title = labels[key] ?? key[0].toUpperCase() + key.slice(1);
      if (Array.isArray(left[key])) {
        const evidence = key === "evidence";
        const index = list => new Map(list.map(row => [evidence ? row.id : JSON.stringify([row.from, row.to]), row]));
        const a = index(left[key]), b = index(right[key]);
        for (const id of new Set([...a.keys(), ...b.keys()])) {
          const item = a.get(id) ?? b.get(id);
          const name = evidence ? "Evidence · " + id : item.from + " → " + item.to;
          if (a.has(id) && b.has(id)) fields(name + " · ", a.get(id), b.get(id));
          else rows.push([name, a.has(id) ? "Present" : "—", b.has(id) ? "Present" : "—"]);
        }
      } else if (left[key] && typeof left[key] === "object") {
        fields(title + " · ", left[key], right[key]);
      } else {
        rows.push([label + title, display(key, left[key]), display(key, right[key])]);
      }
    }
  }
  fields("", current, pinned);
  return rows;
}

export function comparePlan(pin, scenario, result) {
  const then = evaluateScenario(pin.scenario, pin.pinnedAt);
  const live = evaluateScenario(pin.scenario, result.asOf);
  const comparable = ["service", "build", "environment", "synthetic"].every(key => scenario[key] === pin.scenario[key]);
  const maxDelta = comparable && live.impact !== null && result.impact !== null ? live.impact - result.impact : null;
  const changes = changedInputs(scenario, pin.scenario);
  const proof = live.evidence.map((row, i) => [
    row.id ?? row.claim, then.evidence[i]?.status ?? "—", row.status, row.expiresAt ?? "—"
  ]);
  return { then, live, comparable, maxDelta, changes, proof };
}

function scope(s) {
  return [s.synthetic ? "Synthetic" : "Imported", s.service, s.build, s.environment, modes[s.mode]].join(" · ");
}

function group(className, ...children) {
  const node = element("div", null, className);
  node.append(...children);
  return node;
}

function column(label, value, hint) {
  return group("wb-cell", element("span", label, "eyebrow"), element("strong", value), element("small", hint));
}

function metrics(result, comparison) {
  const { status, impactMin, impact, headroom, cap } = result;
  let delta = "Reference";
  if (comparison) {
    const n = comparison.maxDelta;
    delta = !comparison.comparable ? "Different release scope" : n === null ? "Unavailable" :
      n === 0 ? "Same maximum" : (n > 0 ? "+" : "−") + num(Math.abs(n)) + " max vs current";
  }
  const verdict = column("Review now", verdicts[status], comparison ? "At pin · " + verdicts[comparison.then.status] : "Current inputs");
  verdict.dataset.tone = status;
  const expired = result.evidence.filter(row => row.status === "expired").length;
  if (expired) verdict.append(element("small", expired + " expired " + (expired === 1 ? "observation" : "observations"), "warn"));
  return [
    column("Modeled failures", range(impactMin, impact), delta),
    column("Release limit", num(cap), headroom === null ? "Unavailable" :
      num(Math.abs(headroom)) + (headroom < 0 ? " over limit" : " remaining")),
    verdict
  ];
}

function reviewDetails(pin, comparison) {
  const { live, then, changes, proof } = comparison;
  const panel = element("details", null, "wb-details");
  const count = changes.length;
  panel.append(element("summary", count ? count + " changed " + (count === 1 ? "input" : "inputs") + " · Review proof" : "Same inputs · Review proof"));
  // A release may have hundreds of observations. Mount long diffs on demand.
  panel.ontoggle = () => {
    if (!panel.open || panel.childElementCount > 1) return;
    panel.append(element("p", scope(pin.scenario)), element("p", "Pinned " + when(pin.pinnedAt) +
      " · Replayed " + when(live.asOf) + " · Model " + live.version));
    if (changes.length) panel.append(table(["Changed input", "Current case", "Pinned plan"], changes));
    panel.append(element("h3", "Evidence at pin time and now"), table(["Observation", "At pin", "Now", "Expires"], proof));
    if (then.reasons.length) panel.append(element("p", "At pin · " + then.reasons.join(" ")));
    if (live.reasons.length) panel.append(element("p", "Now · " + live.reasons.join(" "), "warn"));
  };
  return panel;
}

export function createWorkbench(container, { getScenario, applyScenario, notify }) {
  let pins = [];
  let stored;
  let snapshot;
  const warning = element("p", "", "warn");
  warning.setAttribute("role", "alert");
  const heading = element("h2", "Compare plans");
  const note = element("p", "", "sub");
  const rows = group("wb-rows");
  const pinAction = button("Pin comparison", () => edit(), "wb-pin");
  const exportAction = button("Export comparisons", exportPins, "quiet");
  container.append(group("title-row", group("wb-heading", heading, note), group("row wb-actions",
    pinAction, button("Import comparisons", importPins, "quiet"), exportAction)), warning, rows);
  try {
    stored = localStorage.getItem(STORAGE);
    if (stored !== null) pins = readComparisons(JSON.parse(stored), now()).map(pin => ({ pin, saved: true }));
  } catch {
    if (stored === undefined) warning.textContent = "Browser storage is unavailable. Pins will last until reload.";
    else {
      warning.append("Saved comparisons could not be validated. They were left untouched. ",
        button("Remove invalid data", () => promptUser("Remove saved comparisons?", "Remove saved copies", [
          element("p", "This deletes the unreadable comparison data in this browser. Signed records are unaffected.")
        ], () => {
          persist([]);
          warning.replaceChildren();
        }), "link danger"));
    }
  }

  function persist(saved) {
    if (localStorage.getItem(STORAGE) !== stored) {
      throw new Error("Saved comparisons changed elsewhere. Export your work and reload before editing saved pins.");
    }
    const value = saved.length ? JSON.stringify(comparisonFile(saved)) : null;
    if (value === null) localStorage.removeItem(STORAGE);
    else localStorage.setItem(STORAGE, value);
    stored = value;
  }

  function update(next, write = false) {
    if (next.length) readComparisons(comparisonFile(next.map(item => item.pin)), now());
    if (write) {
      if (warning.textContent) throw new Error("Browser storage unavailable. Keep this pin in memory instead.");
      persist(next.filter(item => item.saved).map(item => item.pin));
    }
    pins = next;
    const scenario = getScenario();
    render(scenario, evaluateScenario(scenario, now()));
  }

  function promptUser(title, action, content, confirm) {
    const dialog = element("dialog");
    dialog.setAttribute("aria-label", title);
    const form = element("form");
    const error = element("p");
    error.setAttribute("role", "alert");
    const submit = element("button", action, "primary");
    submit.type = "submit";
    form.append(element("h2", title), ...content, error, group("row", submit, button("Cancel", () => dialog.close(), "quiet")));
    form.onsubmit = event => {
      event.preventDefault();
      if (submit.disabled) return;
      try {
        confirm();
        dialog.close();
      } catch (problem) {
        error.textContent = problem instanceof DOMException ? "Browser storage unavailable. Export your work to keep a copy." : problem.message;
      }
    };
    dialog.append(form);
    dialog.onclose = () => {
      dialog.remove();
      // Refreshing a row during a modal action can remove its opener.
      if (document.activeElement === document.body) {
        (pinAction.disabled ? exportAction : pinAction).focus({ preventScroll: true });
      }
    };
    container.append(dialog);
    dialog.showModal();
    return { dialog, submit, error };
  }

  function edit(item) {
    const scenario = item?.pin.scenario ?? structuredClone(getScenario());
    const label = element("label", "Plan name");
    const name = element("input");
    name.maxLength = MAX_NAME;
    name.required = true;
    name.autocomplete = "off";
    name.value = item?.pin.name ?? modes[scenario.mode];
    label.append(name);
    const save = element("input");
    save.type = "checkbox";
    save.checked = item?.saved ?? false;
    save.disabled = !!warning.textContent;
    const storage = element("label", "", "inline");
    storage.append(save, "Save in this browser");
    promptUser(item ? "Rename or save plan" : "Pin comparison", item ? "Apply changes" : "Pin plan", [
      element("p", scope(scenario)), label, storage,
      element("p", (item?.saved ? "Uncheck to remove the saved copy and keep the pin until reload. " :
        "Unchecked pins disappear on reload. ") + "Saved copies stay unencrypted until removed. " + PRIVACY, "sub")
    ], () => {
      const pin = { name: name.value.trim(), scenario, pinnedAt: item?.pin.pinnedAt ?? now() };
      const replacement = { pin, saved: save.checked };
      update(item ? pins.map(row => row === item ? replacement : row) : [...pins, replacement], save.checked || item?.saved);
    });
    name.select();
  }

  function exportPins() {
    promptUser("Export comparisons", "Download JSON", [
      element("p", "Export " + pins.length + " unsigned " + (pins.length === 1 ? "plan" : "plans") + " for offline comparison."),
      element("p", PRIVACY, "sub")
    ], () => download("aegis-comparisons.json", comparisonFile(pins.map(item => item.pin))));
  }

  function importPins() {
    const label = element("label", "Comparison file");
    const input = element("input");
    input.type = "file";
    input.accept = ".json,application/json";
    label.append(input);
    const preview = group("wb-preview");
    let candidate;
    let generation = 0;
    const { dialog, submit, error } = promptUser("Import comparisons", "Add to this tab", [
      element("p", "Unsigned plans only. Review the release scope before adding. Your current inputs and saved records will stay unchanged.", "sub"),
      label, preview
    ], () => update([...pins, ...candidate.map(pin => ({ pin, saved: false }))]));
    submit.disabled = true;
    input.onchange = async () => {
      const ticket = ++generation;
      candidate = undefined;
      submit.disabled = true;
      error.textContent = "";
      preview.replaceChildren();
      try {
        const file = await readFile(input.files[0]);
        if (!dialog.open || ticket !== generation) return;
        const time = now();
        const incoming = readComparisons(file, time);
        readComparisons(comparisonFile([...pins.map(item => item.pin), ...incoming]), time);
        for (const pin of incoming) {
          const result = evaluateScenario(pin.scenario, time);
          preview.append(group("wb-cell", element("strong", pin.name), element("small", scope(pin.scenario)),
            element("small", verdicts[result.status] + " · " + range(result.impactMin, result.impact) + " modeled failures")));
        }
        candidate = incoming;
        submit.disabled = false;
      } catch (problem) {
        if (ticket === generation) error.textContent = problem.message;
      }
    };
  }

  function render(scenario, result) {
    const active = document.activeElement;
    const focus = [...rows.querySelectorAll("button, summary")].indexOf(active);
    const expanded = new Set([...rows.querySelectorAll("details[open]")].map(node => node.closest("article").getAttribute("aria-label")));
    const results = pins.map(({ pin }) => comparePlan(pin, scenario, result));
    snapshot = freshness(results.map(row => row.live));
    pinAction.disabled = pins.length === MAX_PINS || !!result.issues.length;
    exportAction.hidden = !pins.length;
    note.textContent = pins.length ? pins.length + " of " + MAX_PINS + " pins · Unsigned plans, checked against current evidence dates." :
      "Pin up to six versions of this case. Pins disappear on reload unless saved.";
    rows.replaceChildren();
    if (!pins.length) return;
    rows.append(group("wb-grid wb-current", group("wb-cell", element("strong", "Current case"),
      element("small", scope(scenario))), ...metrics(result)));
    pins.forEach((item, i) => {
      const { pin, saved } = item;
      const { live } = results[i];
      const plan = element("article");
      plan.setAttribute("aria-label", pin.name);
      const load = button("Load", () => promptUser("Load “" + pin.name + "”?", "Replace current case", [
        element("p", scope(pin.scenario)), element("p", "This replaces any unpinned edits. Evidence keeps its original dates. Signed records stay unchanged.", "sub")
      ], () => {
        readComparisons(comparisonFile([pin]), now());
        applyScenario(structuredClone(pin.scenario));
        notify("Loaded “" + pin.name + "”. Review the evidence and source dates before deciding.");
      }));
      const remove = button("Delete", () => promptUser("Delete “" + pin.name + "”?", "Delete pin", [
        element("p", saved ? "This also removes the saved comparison from this browser." : "This removes the pin from this tab.")
      ], () => update(pins.filter(row => row !== item), saved)), "link danger");
      const details = reviewDetails(pin, results[i]);
      details.open = expanded.has(pin.name);
      const id = group("wb-cell", element("h3", pin.name), element("small", modes[pin.scenario.mode] +
        (saved ? " · Saved" : " · Tab only")));
      if (!results[i].comparable) id.append(element("small", scope(pin.scenario), "warn"));
      plan.append(group("wb-grid", id, ...metrics(live, results[i]), load),
        group("wb-tools", details, group("row", button("Rename or save", () => edit(item), "link"), remove)));
      rows.append(plan);
    });
    if (focus >= 0) rows.querySelectorAll("button, summary")[focus]?.focus({ preventScroll: true });
  }

  function freshness(results) {
    return JSON.stringify(results.map(result => [result.status, result.reasons, result.evidence.map(row => row.status)]));
  }

  // A pin may expire even when the current case has not changed.
  function refresh() {
    if (!pins.length) return;
    const time = now();
    if (snapshot !== freshness(pins.map(({ pin }) => evaluateScenario(pin.scenario, time)))) {
      const scenario = getScenario();
      render(scenario, evaluateScenario(scenario, time));
    }
  }

  return { render, refresh };
}
