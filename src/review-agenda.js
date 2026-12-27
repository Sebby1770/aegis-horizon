import { MAX_DAYS, planFleet, withinLimit } from "./fleet-model.js";
import { schedulePlan, validateReview } from "./review-window.js";
import { MODEL_VERSION } from "./release-model.js";

const minute = 60_000;
const numbers = new Intl.NumberFormat("en-US");
const num = n => numbers.format(n);
const qty = (n, name) => num(n) + " " + name + (n === 1 ? "" : "s");
const ref = i => "R" + String(i + 1).padStart(2, "0");
const iso = time => new Date(time).toISOString();
const clock = time => iso(time).slice(11, 16);
const date = time => iso(time).slice(0, 10);
const stamp = time => iso(time).replace("T", " ").replace(/(:00)?\.000Z$|Z$/, "");
const period = (start, end) => clock(start) + " – " + (date(start) === date(end) ? "" : date(end) + " ") + clock(end);
const list = rows => rows.map(ref).join(", ") || "None";
const badge = i => `<span class="ref">${ref(i)}</span>`;

function slack(ms) {
  const m = Math.floor(ms / minute);
  return m < 1 ? "&lt;1 min" : m < 60 ? m + " min" : Math.floor(m / 60) + "h " + m % 60 + "m";
}

// Identifiers are the only author-supplied text. Never copy evaluator messages,
// dependency names or observation fields into the document, even on opt-in.
function name(text) {
  const plain = text.replace(/[\u202a-\u202e\u2066-\u2069]/gu, "");
  return "<bdi>" + plain.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;") + "</bdi>";
}

function compare(working, candidate, active) {
  const { plan: a, schedule: first } = working;
  const { plan: b, schedule: second } = candidate;
  const delta = second.scheduled - first.scheduled;
  const change = b.totals.after - a.totals.after;
  const cost = b.daysUsed - a.daysUsed;
  const diff = (n, label) => num(Math.abs(n)) + (n > 0 ? " more " : " fewer ") + label + (Math.abs(n) === 1 ? "" : "s");
  const reviews = delta ? "schedule " + diff(delta, "review") : "schedule the same number of reviews";
  const effort = cost ? "using " + diff(cost, "engineer-day") : "at the same effort";
  const impact = change ? "Modeled failures would " + (change > 0 ? "rise" : "fall") +
    " by " + num(Math.abs(change)) + "." : "Modeled failures would stay the same.";
  const row = (label, { plan, schedule, issues }) => `<tr>
    <th scope="row">${label}${issues.length ? `<small class="warn">${issues.join(" · ")}</small>` : ""}</th>
    <td data-label="Engineer-days">${plan.daysUsed}</td>
    <td data-label="Modeled failures">${num(plan.totals.after)}</td>
    <td data-label="Within limit">${active ? plan.totals.withinAfter + " / " + active : "—"}</td>
    <td data-label="Eligible">${plan.totals.eligibleAfter}</td>
    <td data-label="Scheduled"><strong>${schedule.scheduled}</strong></td>
  </tr>`;
  return `<section><h2><em>01</em> Funding decision</h2>
    <table class="comparison"><thead><tr>
      <th scope="col">Plan</th><th scope="col">Engineer-days</th><th scope="col">Modeled failures</th>
      <th scope="col">Within limit</th><th scope="col">Eligible</th><th scope="col">Scheduled</th>
    </tr></thead><tbody>${row("Working", working)}${row("Candidate", candidate)}</tbody></table>
    <p class="summary">The candidate would ${reviews} ${effort}. ${impact}</p>
    <p class="fine">Totals add upper estimates for separate fault scenarios. Eligibility uses the evaluation time. Scheduled reviews must still qualify when their slot closes.</p>
  </section>`;
}

function timeline(schedule, { parallel, slots, minutes }) {
  const end = schedule.start + slots * minutes * minute;
  const cells = Array.from({ length: slots }, (_, i) => {
    const count = schedule.windows[i]?.entries.length ?? 0;
    const marks = Array.from({ length: parallel }, (_, j) => `<i${j < count ? ' class="used"' : ""}></i>`);
    return `<div>${marks.join("")}<b>${i + 1}</b></div>`;
  });
  return `<figure>
    <figcaption>Review window · UTC</figcaption>
    <strong>${date(schedule.start)}<br>${period(schedule.start, end)}</strong>
    <div class="seats" aria-hidden="true">${cells.join("")}</div>
    <p>${qty(slots, "slot")} of ${qty(minutes, "minute")} · Up to ${parallel} at once</p>
  </figure>`;
}

function agenda({ windows, excluded }, named) {
  if (!windows.length) return `<section><h2><em>02</em> No reviews scheduled</h2>
    <p>Check the ${qty(excluded.length, "release")} outside the window on the action list before setting a new time.</p></section>`;
  let tightest = Infinity;
  const rows = windows.map(({ start, end, entries }, i) => {
    const items = entries.map(({ index, limit, scenario }) => {
      const remaining = limit.time - end;
      tightest = Math.min(tightest, remaining);
      return `<li>
        <div>${badge(index)}${named ? name(scenario.service) + "<small>" + name(scenario.owner) + "</small>" : ""}</div>
        <div>${stamp(limit.time)}<small>${limit.label}</small></div>
        <strong class="${remaining < minute * 30 ? "warn" : "good"}">${slack(remaining)}<small>to spare</small></strong>
      </li>`;
    });
    return `<article>
      <h3>Slot ${i + 1}<span>${period(start, end)}</span><small>${date(start)}</small></h3>
      <ul>${items.join("")}</ul>
    </article>`;
  });
  return `<section class="agenda${named ? " named" : ""}">
    <h2><em>02</em> Candidate agenda <small>All times UTC</small></h2>
    <p>The shortest gap between a slot closing and a required check is <strong>${slack(tightest)}</strong>.</p>
    ${rows.join("")}
  </section>`;
}

function action(row) {
  if (row.projected.status === "defer") return "Deferred";
  const labels = { current: "Keep current", isolate: "Isolate cohort", recover: "Faster recovery", both: "Isolate and recover" };
  return labels[row.option.id] + (row.option.days ? " · " + row.option.days + "d" : "");
}

function hold({ projected: r, proposed: s }) {
  if (!r.cap) return "Request a positive failure allocation.";
  if (!withinLimit(r)) return "Reduce modeled failures by at least " + num(r.impact - r.cap) + ".";
  if (r.exposurePct !== r.exposureMinPct) return "Confirm cohort overlap.";
  if (s.connectorError || Date.parse(r.asOf) - Date.parse(s.window.end) > 1440 * minute) return "Refresh traffic data.";
  if (Date.parse(s.policy.effectiveAt) > Date.parse(r.asOf) || Date.parse(s.policy.expiresAt) <= Date.parse(r.asOf)) {
    return "Confirm policy dates.";
  }
  if (r.evidence.some(e => e.status === "conflict")) return "Resolve conflicting evidence.";
  const missing = ["scope", "recovery"].filter(c => !r.evidence.some(e => e.claim === c && e.status === "current"));
  return missing.length === 2 ? "Verify exposure and recovery." : missing[0] === "scope" ?
    "Verify rollout exposure." : "Rehearse the recovery target.";
}

function outside(item, row) {
  if (item.status === "defer") return "<strong>Deferred</strong>Reassess before launch.";
  if (item.status === "hold") return `<strong class="warn">On hold</strong>${hold(row)}`;
  if (item.status === "expires") return `<strong class="warn">Recheck required</strong>${item.limit.label} at ${stamp(item.limit.time)} UTC.`;
  const reason = item.reasons[0];
  const conflict = reason.startsWith("Same owner") ? "Owner conflict" :
    reason.startsWith("Same service") ? "Service conflict" :
    reason.startsWith("Shared path") ? "Shared dependency" : "Parallel review limit";
  return `<strong class="warn">No slot</strong>${conflict}. Try an earlier or longer window.`;
}

function register(working, candidate, named, locked) {
  const { plan, schedule } = candidate;
  const changed = [];
  const booked = rows => new Map(rows.windows.flatMap(({ entries }, i) => entries.map(e => [e.index, i + 1])));
  const before = booked(working.schedule);
  const after = booked(schedule);
  const add = Array.from(after.keys()).filter(i => !before.has(i));
  const remove = Array.from(before.keys()).filter(i => !after.has(i));
  const rows = plan.rows.map((row, i) => {
    const first = working.plan.rows[i];
    const { scenario: s, projected: r } = row;
    const different = row.option.id !== first.option.id;
    if (different) changed.push(i);
    const identity = named ? `<strong>${name(s.service)}</strong><small>${name(s.build)} · ${name(s.environment)}<br>${name(s.owner)}</small>` : "";
    const timing = after.has(i) ? `<strong class="good">Slot ${after.get(i)}</strong>Confirm evidence and stop conditions.` :
      outside(schedule.excluded.find(e => e.index === i), row);
    return `<tr>
      <th scope="row">${badge(i)}${identity}${locked.includes(i) ? "<small>Locked</small>" : ""}</th>
      <td data-label="Working">${action(first)}</td>
      <td data-label="Candidate">${different ? "<strong>" + action(row) + "</strong>" : action(row)}</td>
      <td data-label="Failures / limit" class="${r.status === "hold" && !withinLimit(r) ? "warn" : ""}">${r.status === "defer" ? "—" : num(r.impact) + "<small>of " + num(r.cap) + "</small>"}</td>
      <td class="next">${timing}</td>
    </tr>`;
  });
  return `<section class="register${named ? " named" : ""}">
    <h2><em>03</em> Owner actions <small>${qty(schedule.excluded.length, "release")} outside the window</small></h2>
    <p>Release numbers follow the original portfolio order. Failure counts and next steps refer to the candidate. Review all holds before making a decision.</p>
    <dl>
      <div><dt>Work changed</dt><dd>${list(changed)}</dd></div>
      <div><dt>Review added</dt><dd>${list(add)}</dd></div>
      <div><dt>Review removed</dt><dd>${list(remove)}</dd></div>
    </dl>
    <table><thead><tr><th scope="col">Release</th><th scope="col">Working</th><th scope="col">Candidate</th>
      <th scope="col">Failures / limit</th><th scope="col">Status and next step</th>
    </tr></thead><tbody>${rows.join("")}</tbody></table>
    <aside><h3>Before the meeting</h3>
      <p>Confirm owner availability, dependencies and evidence for the actual release. Allow time to finish the proposed work. Engineer-days measure effort and do not set a completion date.</p>
      <p>Recalculate if a slot moves or evidence changes. Aegis has sent no invitations and authorized no deployment.</p>
    </aside>
  </section>`;
}

// Rebuild both allocations from their action IDs and a common evaluation
// clock. Nothing in the exported page relies on cached counts or labels.
export function reviewAgenda(working, candidate, options, includeNames = false) {
  const { locked, ...constraints } = options;
  if (!Array.isArray(locked)) throw new RangeError("Provide the list of locked releases.");
  const review = validateReview({ ...constraints, maxFailures: constraints.maxFailures ?? null });
  const { days, requireLimits, maxFailures } = review;
  const scenarios = working.rows.map(row => row.scenario);
  const at = working.rows[0].result.asOf;
  function rebuild(input, locks) {
    if (input.rows.length !== scenarios.length || input.rows.some(({ scenario, result }, i) =>
      result.asOf !== at || (scenario !== scenarios[i] && JSON.stringify(scenario) !== JSON.stringify(scenarios[i])))) {
      throw new Error("Compare plans from the same portfolio, release order and evaluation time.");
    }
    const actions = input.rows.map(row => row.option.id);
    const plan = planFleet(scenarios, at, { objective: "custom", actions, days: MAX_DAYS, locked: locks });
    return { plan, ...schedulePlan(plan, review) };
  }
  const a = rebuild(working, []);
  const b = rebuild(candidate, locked);
  const { schedule, active } = b;
  const named = includeNames === true;
  const status = schedule.synthetic ? "Synthetic exercise" : "Operational inputs";
  const goal = requireLimits ? "Keep every active release within its limit." : "Individual limits apply to scheduled releases.";
  const ceiling = maxFailures == null ? "" : " Portfolio ceiling of " + qty(maxFailures, "modeled failure") + ".";
  const title = !active ? "All releases deferred" : active === 1 ?
    (schedule.scheduled ? "One review fits" : "No review fits") :
    `<span>${schedule.scheduled} of ${active}</span> reviews fit`;
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Aegis Horizon · Owner review agenda</title>
  <style>${styles}</style>
</head>
<body>
<main>
  <header>
    <div class="brand">
      <svg aria-hidden="true" viewBox="0 0 128 128" fill="none" stroke-linecap="round" stroke-width="8">
        <path d="M64 15 103 29v29c0 25-15 46-39 56-24-10-39-31-39-56V29l39-14Z" stroke="#00735c"/>
        <path d="M38 51h34a13 13 0 1 1 0 26H55M90 50h-8M73 79h19M41 79h7" stroke="#142d3d"/>
      </svg>Aegis Horizon
    </div>
    <p>Owner review agenda <time datetime="${iso(at)}">${stamp(at)} UTC</time></p>
  </header>
  <div class="flags"><span>${status}</span><span>Unsigned · Advisory only</span><span>${named ? "Names included" : "Names omitted"}</span></div>
  <div class="lead">
    <div>
      <h1>${title}</h1>
      <p>Maximize reviews within ${qty(days, "engineer-day")}. ${goal}${ceiling}</p>
    </div>
    ${timeline(schedule, review)}
  </div>
  ${compare(a, b, active)}
  ${agenda(schedule, named)}
  ${register(a, b, named, locked)}
  <footer><span>Aegis Horizon · Model ${MODEL_VERSION}</span><span>Tentative schedule · Owner decision required</span></footer>
</main>
</body>
</html>`;
}

const styles = `
* { box-sizing: border-box }
:root { --ink: #142d3d; --muted: #425e6b; --line: #c9d6d6; --green: #006650; --pale: #e3f2eb; background: #eaf0f0; color: var(--ink) }
body { margin: 0; font: 16px/1.48 system-ui,sans-serif; font-variant-numeric: tabular-nums; overflow-wrap: anywhere }
main { max-width: 1100px; margin: 30px auto; background: #fff; padding: 2rem clamp(20px,5vw,66px); border-top: 6px solid var(--ink); box-shadow: 0 10px 42px #172d4010 }
h1,h2,h3,p,figure,ul,dl,dd { margin: 0 }
p,small,.fine { color: var(--muted) }
strong { font-weight: 670 }
small,time { display: block; font-size: .82rem; font-weight: 450 }
header,footer,.brand,.flags,h2 { display: flex; align-items: center; gap: .75rem }
header,footer { justify-content: space-between }
header { padding-bottom: 1.2rem; border-bottom: 1px solid var(--line) }
header p { text-align: right; font-weight: 680; color: var(--ink) }
.brand { font-size: 1.32rem; letter-spacing: -.055em; font-weight: 740; gap: .45rem; line-height: 1.1 }
.brand svg { width: 40px; flex: none }
.flags,figcaption,thead,dt,footer,.ref,h2 small { font: 620 .74rem/1.45 ui-monospace,monospace; color: var(--muted); letter-spacing: .055em; text-transform: uppercase }
.flags,h2,footer { flex-wrap: wrap }
.flags { margin-top: 1.5rem }
.flags span:first-child,.ref { background: var(--pale); color: var(--green); padding: 4px 7px }
.flags span:last-child,h2 small { margin-left: auto }
.lead { display: grid; grid-template-columns: minmax(0,1.45fr) minmax(270px,1fr); align-items: center; gap: 2rem; padding: 1.8rem 0 2rem }
h1 { font: 500 clamp(2.4rem,4.2vw,3.45rem)/1.02 Georgia,serif; letter-spacing: -.055em }
h1 span { display: block; font: 630 1.3em/1 system-ui,sans-serif; color: var(--green); letter-spacing: -.07em }
.lead p { margin-top: .85rem; max-width: 52ch }
figure { background: #f0f5f5; padding: 1.1rem 1.25rem; border-left: 3px solid var(--green) }
figure strong { display: block; margin-top: .4rem; font-size: 1.08rem; line-height: 1.3 }
.lead figure p { font-size: .82rem; margin-top: .5rem }
.seats { display: flex; gap: .32rem; margin-top: 1rem }
.seats div { flex: 1; font-size: .73rem; color: var(--muted); text-align: center }
.seats i { display: block; margin-bottom: .25rem; background: #d6e2e2; height: 9px; border-radius: 2px }
.seats i.used { background: #00765d }
section { border-top: 2px solid var(--ink); padding: 1.05rem 0 1.9rem }
h2 { font-size: 1.46rem; letter-spacing: -.04em; margin-bottom: .78rem; break-after: avoid }
h2 em { font: 620 1rem ui-monospace,monospace; color: var(--green) }
table { width: 100%; border-collapse: collapse; table-layout: fixed }
th,td { padding: .8rem .6rem; text-align: left; border-bottom: 1px solid var(--line) }
.comparison th:not(:first-child),.comparison td { text-align: right }
.comparison th:nth-child(3) { width: 24% }
.comparison th:nth-child(2) { width: 17% }
.comparison tr:last-child td,.comparison tbody tr:last-child th { background: var(--pale); color: var(--green) }
.summary { color: var(--ink); margin: 1rem 0 .35rem; font-weight: 610 }
.fine { font-size: .86rem }
article { display: grid; grid-template-columns: 22% 1fr; gap: 1rem; align-items: center; padding-block: .9rem; border-bottom: 1px solid var(--line) }
h3 { font-size: 1.02rem; letter-spacing: -.025em }
h3 span { display: block; font-weight: 550; font-size: .96rem }
article h3 { border-left: 3px solid #00765d; padding-left: .9rem }
ul { list-style: none; padding: 0 }
li { display: grid; grid-template-columns: 19% minmax(0,1fr) auto; gap: .8rem; align-items: center; font-size: .94rem }
.named li { grid-template-columns: minmax(0,1fr) minmax(0,1.15fr) auto }
li + li { border-top: 1px solid var(--line); margin-top: .54rem; padding-top: .54rem }
li strong { text-align: right }
.ref { display: inline-block; margin-right: .45rem; font-size: .8rem; letter-spacing: .04em }
.good { color: var(--green) }
.warn { color: #9c440b }
dl { display: grid; grid-template-columns: repeat(3,minmax(0,1fr)); gap: 1px; margin: 1.15rem 0 }
dl div { background: #f0f5f5; padding: .9rem }
dd { margin-top: .2rem; font-weight: 610; font-size: .93rem }
.register table { font-size: .87rem }
.register th:first-child { width: 12% }
.register.named th:first-child { width: 20% }
.register th:last-child { width: 27% }
.register td strong,.register th strong { display: block }
.register td:nth-child(3) strong { color: var(--green) }
.register small { font-size: .8rem }
.register th strong { margin-top: .25rem }
.register tbody tr:nth-child(even) { background: #f5f8f8 }
aside { margin-top: 1.5rem; padding: 1.15rem 1.35rem; background: #f1f1fa }
aside p { margin-top: .4rem; font-size: .92rem }
footer { border-top: 1px solid var(--line); padding-top: 1.1rem; font-size: .69rem }
@media screen and (max-width: 830px) {
  main { margin: 0; padding: 1.25rem 5vw }
  .brand { font-size: 1.03rem }
  .brand svg { width: 32px }
  header p,header time { font-size: .74rem }
  .flags,h2 { gap: .58rem }
  .flags,h2 small { font-size: .66rem }
  .flags span:last-child,h2 small { margin-left: 0 }
  .lead { grid-template-columns: minmax(0,1fr); gap: 1.2rem; padding-block: 1.25rem }
  .lead p { font-size: .92rem }
  h2 { font-size: 1.24rem }
  table,tbody { display: block }
  thead { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%) }
  th,td { padding: 0; border: 0; text-align: left }
  tbody tr { display: grid; grid-template-columns: repeat(2,minmax(0,1fr)); gap: .7rem; padding: .88rem; border-bottom: 1px solid var(--line) }
  .comparison tr:last-child { background: var(--pale) }
  .comparison td { text-align: left }
  td[data-label]::before { content: attr(data-label); display: block; font-size: .73rem; color: var(--muted) }
  .register th:first-child,.register.named th:first-child,.next { width: auto; grid-column: 1/-1 }
  .register td:nth-child(4) { grid-column: 1/-1 }
  .register td:nth-child(4) small { display: inline; margin-left: .35rem }
  dl { grid-template-columns: minmax(0,1fr) }
  dl div { padding: .68rem .85rem }
  article { grid-template-columns: minmax(0,1fr); gap: .7rem }
  h3 span { display: inline; margin-left: .7rem }
  li,.named li { grid-template-columns: minmax(0,1fr) auto; gap: .65rem }
  li div:first-child { grid-column: 1/-1 }
}
@page { size: A4; margin: 15mm }
@media print {
  :root { background: white; print-color-adjust: exact; -webkit-print-color-adjust: exact; font-size: 12px }
  main { width: 100%; margin: 0; padding: 1rem 0 0; box-shadow: none }
  .lead { grid-template-columns: minmax(0,1.4fr) minmax(215px,1fr); padding-block: 1.5rem; gap: 1rem }
  h1 { font-size: 3rem }
  figure { padding: .8rem 1rem }
  .seats i { height: 6px }
  article { padding-block: .74rem }
  th,td { padding: .75rem .42rem }
  .register { break-before: page }
  tr,article,aside,footer,.lead { break-inside: avoid }
  thead { display: table-header-group }
}
`;
