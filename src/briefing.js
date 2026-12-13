import { evaluateScenario, withMode } from "./release-model.js";
import { $, button, element, modes, now, num, pct, range, verdicts, when } from "./review-view.js";

const failures = r => range(r.impactMin, r.impact);
const exposure = r => range(r.exposureMinPct, r.exposurePct) + "%";
const origin = s => s.synthetic ? "Synthetic exercise" : "Imported data";
const chapters = ["Decision", "Exposure", "Alternatives", "Handoff"];

function nextStep(s, r) {
  if (r.status === "defer") return "Set the next review date and name the owner who will reopen the change.";
  if (r.status === "eligible") return "Confirm the stop conditions and rollback owner before recording a decision.";
  if (r.impact == null) return "Correct the review inputs before comparing plans.";
  if (!r.cap) return "Defer and revisit the exhausted allocation with the policy owner.";
  if (r.impact > r.cap) {
    const best = r.options.filter(o => o.pareto).sort((a, b) => a.days - b.days)[0];
    if (!best) return "No modeled intervention fits the available effort and limit. Revisit capacity or defer.";
    return best.label + " is the lowest-effort modeled option within the limit. Allow " + num(best.days) +
      " engineer-days and rehearse it. The estimate is " + num(best.impact) + " failures at the upper bound.";
  }
  if (r.exposureMinPct !== r.exposurePct) return "Measure the overlap between cohorts before relying on the estimate.";
  return "Resolve the outstanding review checks and reassess with current evidence.";
}

// Always evaluate from the same starting case. Visiting a synthetic option must
// never rewrite the original evidence when the presenter returns to it.
export function projectBrief(start, mode, asOf) {
  const options = Object.keys(modes).map(key => {
    const plan = key === start.mode ? start : withMode(start, key);
    const result = evaluateScenario(plan, asOf);
    return { plan, result };
  });
  const { plan, result } = options.find(o => o.plan.mode === mode) ?? options[0];
  const original = options.find(o => o.plan === start);
  const checks = ["scope", "recovery"].map(claim => {
    const rows = result.evidence.filter(row => row.claim === claim && row.status !== "superseded");
    const current = rows.filter(row => row.status === "current");
    const status = current.length ? "current" : rows.find(row => row.status === "conflict")?.status ?? rows[0]?.status ?? "missing";
    const dates = current.map(row => Date.parse(row.expiresAt)).filter(Number.isFinite);
    return { label: claim === "scope" ? "Exposure" : "Recovery", status,
      expires: dates.length ? Math.min(...dates) : null };
  });
  return { plan, result, original, options, checks, action: nextStep(plan, result) };
}

function group(className, ...children) {
  const node = element("div", null, className);
  node.append(...children);
  return node;
}
function stat(key, value) {
  return group("brief-stat", element("span", key), element("strong", value));
}
function caption(r) {
  if (r.impact === null) return "Unknown impact";
  if (!r.cap) return "No allocation remains";
  if (!r.headroom) return "At the release limit";
  return num(Math.abs(r.headroom)) + (r.headroom < 0 ? " over limit" : " below limit");
}

function outcome({ plan: s, result: r }) {
  const size = Math.max(r.impact, r.cap, 1);
  const bar = group("brief-meter", element("i"), element("b"));
  bar.setAttribute("aria-hidden", "true");
  bar.style.setProperty("--fill", (100 * r.impact / size) + "%");
  bar.style.setProperty("--limit", (100 * r.cap / size) + "%");
  const figures = group("brief-figure",
    element("span", "Modeled failed requests", "eyebrow"),
    element("strong", failures(r), "brief-value"),
    element("span", caption(r), "brief-balance"),
    bar,
    group("brief-stats", stat("Release limit", num(r.cap)), stat("Budget remaining", num(r.remaining))));
  const summary = r.status === "defer" ? "Deferral keeps this change out of the release. Agree when to reassess." :
    "If the fault occurs, " + exposure(r) + " of traffic is exposed for " + num(s.recoveryMin) +
    " minutes. The model assumes " + pct(s.failurePct) + " of exposed requests fail.";
  return group("brief-split",
    group("brief-copy", element("h2", verdicts[r.status]), element("p", summary),
      element("p", r.reasons[0] || "The release owner makes the final call.", "brief-note")), figures);
}

function cohorts({ plan: s, result: r }) {
  const target = s.mode === "defer" ? 0 : s.mode === "full" ? 100 : s.rolloutPct;
  const extra = range(r.exposureMinPct - target, r.exposurePct - target) + "%";
  const grid = group("brief-grid");
  grid.setAttribute("aria-hidden", "true");
  // Fill partial cells too. Stripes mark uncertainty between lower and upper bounds.
  for (let i = 0; i < 100; i++) {
    const cell = element("i");
    for (const [key, value] of [["target", target], ["known", r.exposureMinPct], ["total", r.exposurePct]]) {
      cell.style.setProperty("--" + key, (100 * Math.max(0, Math.min(1, value - i))) + "%");
    }
    grid.append(cell);
  }
  const uncertain = r.exposureMinPct !== r.exposurePct;
  const explanation = {
    shared: uncertain ? "The shared cohort overlaps the rollout by an unknown amount. Stripes show the uncertain share. The review uses the upper bound." :
      "The rollout reaches " + pct(target) + " of traffic. A shared dependency adds " + extra +
        " after accounting for overlap.",
    full: "Every eligible request enters the rollout. There is no separate spillover cohort.",
    isolated: "Only the target cohort is exposed in this plan. Confirm that the service can isolate it in a rehearsal.",
    defer: "With the change deferred, neither cohort is exposed to the modeled release fault."
  };
  return group("brief-split",
    group("brief-copy", element("h2", exposure(r) + " exposed"), element("p", explanation[s.mode]),
      element("p", num(s.rpm) + " eligible requests per minute. A request count cannot tell us how many distinct people are affected.", "brief-note")),
    group("brief-figure", element("span", "Share of eligible traffic", "eyebrow"), grid,
      group("brief-stats", stat("Rollout", pct(target)), stat("Shared spillover", extra))));
}

function alternatives(view, select) {
  const { result: r, original, options, plan: s } = view;
  const list = group("brief-options");
  const max = Math.max(1, r.cap, ...options.map(o => o.result.impact ?? 0));
  for (const { plan, result } of options) {
    const key = plan.mode;
    const control = button("", () => select(key));
    const disabled = result.impact === null || result.issues.length > 0;
    control.disabled = disabled;
    control.dataset.option = key;
    control.setAttribute("aria-pressed", String(key === s.mode));
    const meter = group("brief-line", element("i"));
    meter.setAttribute("aria-hidden", "true");
    meter.style.setProperty("--fill", (100 * (result.impact || 0) / max) + "%");
    meter.style.setProperty("--limit", (100 * r.cap / max) + "%");
    control.append(group("brief-pair", element("strong", modes[key]), element("span", disabled ? "Unavailable" : failures(result))),
      meter, group("brief-pair", element("small", disabled ? result.issues[0] : verdicts[result.status]),
        element("small", key === original.plan.mode ? "Original" : "")));
    list.append(control);
  }
  const delta = r.impact - original.result.impact;
  const change = delta === 0 ? "Same upper bound as the original." :
    num(Math.abs(delta)) + (delta < 0 ? " fewer" : " more") + " failures at the upper bound.";
  return group("brief-split",
    group("brief-copy", element("h2", "Which plan fits?"),
      element("p", change + " " + caption(r) + "."),
      element("p", "Choose a plan to preview. The white mark shows the " + num(r.cap) +
        " limit. Changes stay in this briefing until you apply them.", "brief-note")), list);
}

function handoff(view, save) {
  const { plan, result, checks, action } = view;
  const rows = group("brief-checks", stat("Service owner", plan.owner), stat("Policy owner", plan.policy.owner));
  for (const row of checks) {
    rows.append(stat(row.label + " evidence", row.status + (row.expires ? " · expires " + when(row.expires) : "")));
  }
  const reasons = element("ul");
  for (const reason of result.reasons) reasons.append(element("li", reason));
  const include = element("input");
  include.type = "checkbox";
  include.id = "briefInclude";
  const label = element("label");
  label.append(include, " Include service, build and owner names");
  rows.append(group("brief-save", button("Download brief", () => save(include.checked)), label,
    element("small", "Unsigned HTML includes review metrics. Check before sharing.")));
  return group("brief-split", group("brief-copy", element("h2", verdicts[result.status]),
    element("p", action), reasons), rows);
}

// Construct a separate, script-free document. Export only allow-listed values,
// never HTML from the active page, observation text, digests or source paths.
export function briefFile(view, includeNames) {
  const { plan, result, checks, options, action } = view;
  const doc = document.implementation.createHTMLDocument("Aegis Horizon · Release briefing");
  const csp = doc.createElement("meta");
  csp.httpEquiv = "Content-Security-Policy";
  csp.content = "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'";
  doc.documentElement.lang = "en";
  const encoding = element("meta");
  encoding.setAttribute("charset", "utf-8");
  doc.head.prepend(encoding, csp);
  const mobile = element("meta");
  mobile.name = "viewport";
  mobile.content = "width=device-width, initial-scale=1";
  doc.head.append(mobile, element("style", `
    body{color:#132d3a;max-width:50rem;margin:5vh auto;padding:0 4vw;font:16px/1.45 system-ui,sans-serif;overflow-wrap:anywhere}
    h1{font-size:2.4em;line-height:1.1;letter-spacing:-.045em;margin:.4em 0}
    h2{font-size:1.15em;margin:1.3em 0 .4em} p{margin:.5em 0} small{color:#41596e}
    header{border-bottom:3px solid #08705e;padding-bottom:1em;font-weight:bold;color:#075f50}
    table{width:100%;font-variant-numeric:tabular-nums;border-collapse:collapse}
    th,td{padding:.55em .4em;border-bottom:1px solid #b9ccd2;text-align:left} tr[data-picked]{font-weight:bold;color:#075f50}
    footer{margin-top:2em;border-top:1px solid #91a7b3;padding-top:.8em} li{margin:.3em 0}
    @media(max-width:520px){table{font-size:.8em}th,td{padding:.5em .25em}}
    @media print{@page{size:A4;margin:16mm}body{font-size:10pt;padding:0;margin:0}tr,footer{break-inside:avoid}}
  `));
  const body = doc.body;
  body.append(element("header", "AEGIS HORIZON    /    " + origin(plan) + "    /    Unsigned briefing"),
    element("h1", verdicts[result.status]));
  if (includeNames) {
    body.append(element("p", plan.service + " · " + plan.build + " · " + plan.environment),
      element("p", "Service owner · " + plan.owner + "    /    Policy owner · " + plan.policy.owner));
  }
  body.append(element("h2", modes[plan.mode] + " · " + failures(result) + " modeled failed requests"),
    element("p", num(plan.rpm) + " requests/min × " + exposure(result) + " exposed × " + pct(plan.failurePct) +
      " failure × " + num(plan.recoveryMin) + " minutes. " + caption(result) + "."),
    element("p", "Release limit of " + num(result.cap) + " failures from " + pct(plan.policy.allocationPct) +
      " of the remaining " + num(result.remaining) + "."),
    element("h2", "Alternatives at the same recovery time"));
  const table = element("table");
  const head = table.createTHead().insertRow();
  for (const label of ["Plan", "Exposed", "Failures", "Review"]) head.append(element("th", label));
  const tbody = table.createTBody();
  for (const o of options) {
    const row = tbody.insertRow();
    if (o.plan.mode === plan.mode) row.setAttribute("data-picked", "");
    const r = o.result;
    for (const value of [modes[o.plan.mode], r.impact == null ? "—" : exposure(r), failures(r),
      r.issues.length ? "Unavailable" : verdicts[r.status]]) row.insertCell().textContent = value;
  }
  body.append(table, element("h2", "Review checks"));
  for (const row of checks) body.append(element("p", row.label + " evidence · " + row.status +
    (row.expires ? " · expires " + new Date(row.expires).toISOString() : "")));
  for (const reason of result.reasons) body.append(element("p", reason));
  body.append(element("h2", "Next step"), element("p", action), element("footer",
    "Evaluated " + result.asOf + " · Model " + result.version + ". Conditional fault estimates only. " +
    "Recheck the evidence before deciding. This snapshot confers no release approval."));
  return "<!doctype html>\n" + doc.documentElement.outerHTML;
}

function signature(view) {
  return JSON.stringify(view.options.map(o => [o.result.status, o.result.reasons,
    o.result.evidence.map(e => e.status)]));
}

export function createBriefing(getScenario, apply) {
  const dialog = $("briefDialog");
  const nav = $("briefNav");
  const next = $("briefNext");
  const back = $("briefPrev");
  let page, start, view;

  function redraw(move = true) {
    const { plan, result } = view;
    const final = page === chapters.length - 1;
    dialog.dataset.tone = result.status;
    $("briefOrigin").textContent = origin(plan);
    $("briefCase").textContent = "0" + (page + 1) + " / " + chapters[page] + "   ·   " +
      plan.service + "   /   " + plan.build + "   /   " + modes[plan.mode];
    const slide = [outcome, cohorts, v => alternatives(v, select), v => handoff(v, save)][page](view);
    $("briefSlide").replaceChildren(slide);
    back.disabled = !page;
    next.textContent = !final ? "Next →" : plan === start ? "Return to review" : "Apply to review";
    for (const [i, item] of Array.from(nav.children).entries()) {
      if (i === page) item.setAttribute("aria-current", "step");
      else item.removeAttribute("aria-current");
    }
    if (move) {
      $("briefBody").scrollTop = 0;
      $("briefBody").focus({ preventScroll: true });
    }
  }
  function select(mode) {
    view = projectBrief(start, mode, now());
    redraw(false);
    dialog.querySelector('[data-option="' + mode + '"]').focus({ preventScroll: true });
  }
  function refresh() {
    if (!dialog.open) return false;
    if (start !== getScenario()) {
      dialog.close();
      return true;
    }
    const previous = view;
    view = projectBrief(start, view.plan.mode, now());
    if (signature(previous) === signature(view)) return false;
    redraw();
    $("briefSlide").prepend(element("p", "Review checks changed during this briefing. Recheck the recommendation.", "warn"));
    return true;
  }
  function save(includeNames) {
    if (refresh()) return;
    const data = briefFile(view, includeNames);
    const url = URL.createObjectURL(new Blob([data], { type: "text/html;charset=utf-8" }));
    const link = element("a");
    link.download = "aegis-release-brief.html";
    link.href = url;
    dialog.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
  }
  function go(index) {
    if (index < 0 || index >= chapters.length || index === page || refresh()) return;
    page = index;
    redraw();
  }
  chapters.forEach((label, i) => {
    const step = button("", () => go(i));
    step.setAttribute("aria-label", label);
    const number = element("span", "0" + (i + 1));
    number.setAttribute("aria-hidden", "true");
    step.append(number, element("span", label));
    nav.append(step);
  });
  back.onclick = () => go(page - 1);
  next.onclick = () => {
    if (page < chapters.length - 1) return go(page + 1);
    if (refresh()) return;
    if (view.plan !== start) apply(view.plan);
    dialog.close();
    window.scrollTo(0, 0);
    $("headline").focus({ preventScroll: true });
  };
  $("briefExit").onclick = () => dialog.close();
  dialog.addEventListener("close", () => {
    if (dialog.open) return;
    if (location.hash === "#brief") history.replaceState(null, "", "#review");
    $("briefSlide").replaceChildren();
    view = start = null;
  });
  dialog.addEventListener("keydown", event => {
    if (event.ctrlKey || event.altKey || event.metaKey || event.shiftKey) return;
    const index = { ArrowLeft: page - 1, ArrowRight: page + 1, Home: 0, End: chapters.length - 1 }[event.key];
    if (!Number.isInteger(index)) return;
    event.preventDefault();
    go(index);
  });
  return {
    open() {
      if (document.querySelector("dialog[open]")) return;
      start = getScenario();
      view = projectBrief(start, start.mode, now());
      if (view.result.impact == null) return;
      page = 0;
      dialog.showModal();
      redraw();
    },
    refresh
  };
}
