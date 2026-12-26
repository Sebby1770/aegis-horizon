import { MODEL_VERSION } from "./release-model.js";
import { planFleet, strategyNames, withinLimit } from "./fleet-model.js";
import { evidenceSnapshot } from "./evidence-desk.js";
import { simulateIncident } from "./incident-room.js";
import { scorePlan, shockBounds } from "./frontier.js";

const numbers = new Intl.NumberFormat("en-US");
const num = n => numbers.format(n);
const code = i => "R" + String(i + 1).padStart(2, "0");
const actions = { current: "Keep current", isolate: "Isolate", recover: "Faster recovery", both: "Isolate and recover" };
const plural = (n, word) => num(n) + " " + word + (n === 1 ? "" : "s");
const percent = (n, total) => (100 * n / Math.max(1, total)).toFixed(4) + "%";
const band = (value, largest) => `<span class="track" aria-hidden="true"><i style="width:${percent(value, largest)}"></i></span>`;

// Names are the only user-authored strings the document can render. Keep
// them out of attributes and remove direction overrides in copied labels.
function identity(value) {
  const plain = value.replace(/[\u202a-\u202e\u2066-\u2069]/gu, "");
  return "<bdi>" + plain.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;") + "</bdi>";
}

function verdicts(snapshot) {
  const states = [
    ["Eligible for review", snapshot.eligible, "#00735c"],
    ["Evidence gaps only", snapshot.recoverable, "#b55c0d"],
    ["Other holds", snapshot.blocked, "#a33945"],
    ["Deferred", snapshot.deferred, "#637384"]
  ];
  let offset = 0;
  const segments = states.map(([, count, color]) => {
    const width = 100 * count / snapshot.rows.length;
    const arc = count ? `<circle cx="52" cy="52" r="43" pathLength="100" stroke="${color}"
      stroke-dasharray="${width} 100" stroke-dashoffset="-${offset}"/>` : "";
    offset += width;
    return arc;
  });
  return `<figure class="split"><figcaption>Plan A · Review status</figcaption>
    <div class="ring" aria-hidden="true"><svg viewBox="0 0 104 104" fill="none" stroke-width="10">${segments.join("")}</svg>
      <span>${snapshot.rows.length}<small>${snapshot.rows.length === 1 ? "release" : "releases"}</small></span></div>
    <ul>${states.map(([label, count, color]) =>
      `<li><i style="background:${color}"></i>${label}<strong>${count}</strong></li>`).join("")}</ul></figure>`;
}

function choice(a, b) {
  const difference = b.totals.eligibleAfter - a.totals.eligibleAfter;
  const impact = b.totals.after - a.totals.after;
  const days = b.daysUsed - a.daysUsed;
  const reviews = difference ? "make " + Math.abs(difference) + (difference > 0 ? " more" : " fewer") +
    (Math.abs(difference) === 1 ? " release" : " releases") + " eligible for review" : "leave the eligible count unchanged";
  const effort = days ? "use " + Math.abs(days) + (days > 0 ? " more" : " fewer") +
    (Math.abs(days) === 1 ? " engineer-day" : " engineer-days") : "use the same effort";
  const total = !impact ? "keep modeled failures unchanged" :
    (impact > 0 ? "increase" : "reduce") + " modeled failures by " + num(Math.abs(impact));
  return `Plan B would ${effort}, ${reviews} and ${total}.`;
}

function allocation(a, b, settings, comparison) {
  const count = a.rows.length;
  function line(label, name, days, impact, within, eligible, tone = "") {
    return `<div class="line ${tone}">
      <div><strong>${label}</strong><small>${name}</small></div>
      <div class="effort"><small>Days used</small>${days}</div>
      <div class="measure"><small>Modeled failures</small>${band(impact, a.totals.before)}<strong>${num(impact)}</strong></div>
      <div class="score"><small>Within limit</small>${within} / ${count}</div>
      <div class="score"><small>Eligible</small>${eligible} / ${count}</div>
    </div>`;
  }
  function strategy(plan, config, key) {
    const t = plan.totals;
    return line("Plan " + key, strategyNames[config.objective] + " · " + (config.locked?.length ?? 0) + " locked",
      plan.daysUsed + " / " + config.days, t.after, t.withinAfter, t.eligibleAfter, key);
  }
  return `<section><h2><em>01</em> Allocation</h2>
    <div class="line heads"><span>Strategy</span><span>Days used</span><span>Modeled failures</span><span>Within limit</span><span>Eligible</span></div>
    ${line("Current", "Before intervention", "—", a.totals.before, a.totals.withinBefore, a.totals.eligibleBefore)}
    ${strategy(a, settings, "A")}${strategy(b, comparison, "B")}
    <p class="note"><strong>Decision point</strong> ${choice(a, b)}</p></section>`;
}

function stressFor(plan, shock) {
  const { maxTraffic, maxRecovery } = shockBounds(plan);
  if (shock === null && (maxTraffic < 2000 || maxRecovery < 1000)) return null;
  const point = shock ?? { traffic: 2000, recovery: 1000 };
  const total = scorePlan(plan, point);
  const cases = plan.rows.flatMap((row, index) => row.projected.status === "defer" ? [] :
    [{ index, ...scorePlan({ rows: [row] }, point) }]);
  return { ...total, cases, traffic: point.traffic / 100, recovery: point.recovery / 100 };
}

function trial(name, value, within, count, peak) {
  return `<div class="trial"><span>${name}</span><strong>${num(value)}</strong>
    <span>${within} / ${count} fit</span>${band(value, peak)}</div>`;
}

function rehearsal(a, stress, alternate, active) {
  if (!active) return `<section><h2><em>02</em> Rehearsals</h2><p>All releases are deferred. Reassess the portfolio before testing a new window.</p></section>`;
  const { list, optimized } = simulateIncident(a, true);
  const saving = list.impact - optimized.impact;
  const added = stress?.cases.filter(c => !c.within && withinLimit(a.rows[c.index].projected));
  const breach = added?.length ? added.map(c => code(c.index)).join(", ") +
    (added.length === 1 ? " crosses" : " cross") + " the limit under stress in A." : "No additional releases breach their limits in A.";
  const peak = stress && Math.max(stress.impact, alternate.impact);
  const stressChart = stress ? `<p>Traffic +${num(stress.traffic)}% · Recovery time +${num(stress.recovery)}%. Both plans use the same increase and retain their limits.</p>
    ${trial("Plan A", stress.impact, stress.within, active, peak)}
    ${trial("Plan B", alternate.impact, alternate.within, active, peak)}<p>${breach}</p>` :
    "<p>This stress test would exceed the model’s input range. Choose a smaller increase in Stress sweep.</p>";
  return `<section><h2><em>02</em> Rehearsals <small>Active releases</small></h2>
    <div class="pair">
      <article><h3>Which plan holds up under stress?</h3>${stressChart}</article>
      <article><h3>What if services fail together?</h3>
        <p>A separate drill for plan A assumes two minutes to detection, up to two teams and rollback in one fifth of recovery time.</p>
        ${trial("List order", list.impact, list.within, active, list.impact)}
        ${trial("Optimized", optimized.impact, optimized.within, active, list.impact)}
        <p>${saving ? "Reordering cuts modeled failures by " + num(saving) + "." : "Reordering yields no further reduction."}</p>
      </article>
    </div></section>`;
}

// Do not reproduce evaluator descriptions or observation details. Map
// well-known conditions to an initial owner task and keep every hold visible.
function nextAction(row) {
  const { kind, result: r } = row;
  if (kind === "defer") return "Reassess before rescheduling.";
  if (kind === "eligible") return "Confirm stop conditions with the owner.";
  if (!r.cap) return "Request a positive failure allocation.";
  if (!withinLimit(r)) return "Cut modeled failures by at least " + num(r.impact - r.cap) + " or defer.";
  if (r.exposureMinPct !== r.exposurePct) return "Confirm traffic overlap.";
  if (kind === "blocked") return "Check policy dates, data freshness and all holds.";
  if ([row.scope, row.recovery].some(c => c.status === "conflict")) return "Resolve conflicting observations.";
  if (row.scope.status === "current") return "Rehearse the recovery target.";
  if (row.recovery.status === "current") return "Verify exposure for this rollout.";
  return "Verify exposure and rehearse recovery.";
}

function reviewChanges(a, b) {
  const gain = [], loss = [];
  a.rows.forEach(({ projected }, i) => {
    const before = projected.status === "eligible";
    const after = b.rows[i].projected.status === "eligible";
    if (before !== after) (after ? gain : loss).push(code(i));
  });
  if (!gain.length && !loss.length) return "Both plans leave the same releases eligible for review.";
  const entry = (ids, label) => ids.length ? ids.join(", ") + (ids.length === 1 ? " is " : " are ") + label + "." : "";
  return [entry(gain, "eligible only in B"), entry(loss, "eligible only in A")].filter(Boolean).join(" ");
}

function register(a, b, proof, stress, named) {
  function work(row, config) {
    if (row.projected.status === "defer") return "Deferred";
    const cost = row.option.days ? " · " + row.option.days + "d" : "";
    return `<span>${config} · ${actions[row.option.id]}${cost}</span>`;
  }
  const labels = { eligible: "Eligible for review", defer: "Deferred", proof: "Hold · Evidence", blocked: "Hold" };
  const rows = proof.rows.map((row, i) => {
    const { scenario: s, result: r } = row;
    const shot = stress?.cases.find(c => c.index === i);
    const name = named ? `<strong>${identity(s.service)}</strong><small>${identity(s.build)} · ${identity(s.environment)}<br>${identity(s.owner)}</small>` : "";
    const action = row.kind === "defer" ? "Deferred" : work(a.rows[i], "A") + work(b.rows[i], "B");
    const count = row.kind === "defer" ? "—" : num(r.impact);
    return `<tr>
      <th scope="row"><span class="ref">${code(i)}</span>${name}</th>
      <td data-label="Intervention" class="work">${action}</td>
      <td data-label="A failures">${count}</td>
      <td data-label="Stress" class="${shot && !shot.within ? "over" : ""}">${shot ? num(shot.impact) : "—"}</td>
      <td data-label="Limit">${num(r.cap)}</td>
      <td class="task"><strong class="${row.kind}">${labels[row.kind]}</strong>${nextAction(row)}</td>
    </tr>`;
  });
  return `<section class="register"><h2><em>03</em> Owner actions <small>Plan A · Before release</small></h2>
    <p>${named ? "Service, build, environment and owner are included." : "Match release numbers to the original portfolio order."}
    Each row shows the first action to take. Review all open issues before a decision.</p>
    <table class="${named ? "named" : ""}">
      <thead><tr><th scope="col">Release</th><th scope="col">Intervention</th><th scope="col">A failures</th>
      <th scope="col">Stress</th><th scope="col">Limit</th><th scope="col">Status and next action</th></tr></thead>
      <tbody>${rows.join("")}</tbody>
    </table>
    <p class="change"><strong>Review eligibility</strong> ${reviewChanges(a, b)}</p>
    <p class="fine">Stress shows plan A under the same traffic and recovery assumptions as the rehearsal. A dash marks a deferred release or unavailable test. Eligibility uses the unstressed plan. An owner must confirm the evidence and approve each release.</p>
  </section>`;
}

// Recompute both strategies from one validated input set. No serialized
// session, embedded data object, dependencies, traces or source references.
export function portfolioReport(plan, settings, comparison, includeNames = false, shock = null) {
  settings = { objective: "limits", days: 8, ...settings };
  comparison = { objective: "review", days: settings.days, ...comparison };
  const scenarios = plan.rows.map(row => row.scenario);
  const at = new Date(plan.rows[0].result.asOf).toISOString();
  const a = planFleet(scenarios, at, settings);
  const b = planFleet(scenarios, at, comparison);
  const proof = evidenceSnapshot(a, true);
  const active = a.rows.length - proof.deferred;
  const stress = stressFor(a, shock);
  const reduction = a.totals.before - a.totals.after;
  const headline = reduction ? `<span>${num(reduction)}</span> fewer modeled ${reduction === 1 ? "failure" : "failures"}` :
    active ? "No reduction in modeled failures" : "All releases deferred";
  const tone = scenarios[0].synthetic ? "Synthetic exercise" : "Operational inputs";
  const named = includeNames === true;
  const stamp = at.slice(0, 10) + " · " + at.slice(11, 16) + " UTC";
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Aegis Horizon · Portfolio decision report</title>
  <style>${styles}</style>
</head>
<body>
  <main>
    <header>
      <div class="brand"><svg aria-hidden="true" viewBox="0 0 128 128" fill="none" stroke-linecap="round" stroke-width="8">
        <path d="M64 15 103 29v29c0 25-15 46-39 56-24-10-39-31-39-56V29l39-14Z" stroke="#00735c"/>
        <path d="M38 51h34a13 13 0 1 1 0 26H55M90 50h-8M73 79h19M41 79h7" stroke="#142d3d"/>
      </svg>Aegis Horizon</div>
      <p>Portfolio decision report <time datetime="${at}">${stamp}</time></p>
    </header>
    <div class="flags"><span>${tone}</span><span>Unsigned · Advisory only</span><span>${named ? "Names included" : "Names omitted"}</span></div>
    <div class="lead"><div><h1>${headline}</h1>
      <p>Plan A uses ${plural(a.daysUsed, "engineer-day")}. ${a.totals.withinAfter} of ${a.rows.length} ${a.rows.length === 1 ? "release fits its limit" : "releases fit their limits"}.
      ${proof.eligible} ${proof.eligible === 1 ? "qualifies" : "qualify"} for owner review.</p></div>${verdicts(proof)}</div>
    ${allocation(a, b, settings, comparison)}
    ${rehearsal(a, stress, stressFor(b, shock), active)}
    <p class="fine">Allocation totals add upper failure estimates from separate fault scenarios that may overlap. They do not predict outage frequency or count unique users. Each rehearsal uses its own scale.</p>
    ${register(a, b, proof, stress, named)}
    <footer>Aegis Horizon 7.0 · Model ${MODEL_VERSION}<span>Unsigned snapshot · No deployment authorized</span></footer>
  </main>
</body>
</html>`;
}

const styles = `
* { box-sizing: border-box }
:root { --ink: #142d3d; --slate: #475f6b; --green: #006650; --line: #c9d6d6; --pale: #e3f2eb; color: var(--ink); background: #eaf0f0 }
body { margin: 0; font: 16px/1.5 system-ui, sans-serif; font-variant-numeric: tabular-nums; overflow-wrap: anywhere }
main { width: min(1160px,100%); margin: 30px auto; background: #fff; border-top: 6px solid var(--ink); padding: 2.2rem clamp(20px,5vw,68px); box-shadow: 0 8px 50px #2033490b }
h1,h2,h3,p,figure,ul { margin: 0 }
strong { font-weight: 650 }
p,small { color: var(--slate) }
header,footer,.brand,.flags,.split li,h2 { display: flex; align-items: center }
header,footer { justify-content: space-between; padding-bottom: 1.25rem; border-bottom: 1px solid var(--line); gap: 12px }
header p { text-align: right; color: var(--ink); font-weight: 630; font-size: .96rem }
header time { display: block; font-size: .8rem; color: var(--slate); font-weight: 450 }
.brand { gap: .45rem; font-size: 1.33rem; font-weight: 740; letter-spacing: -.05em; line-height: 1.1 }
.brand svg { width: 39px; flex: none }
.flags,figcaption,.heads,h2 small,.ref,th[scope=col],footer { font: 650 .74rem/1.4 ui-monospace,monospace; letter-spacing: .07em; text-transform: uppercase; color: var(--slate) }
.flags { margin-top: 1.5rem; flex-wrap: wrap; gap: .55rem 1.2rem }
.flags span:first-child { background: var(--pale); color: var(--green); padding: 5px 9px }
.flags span:last-child { margin-left: auto }
.lead { display: grid; grid-template-columns: minmax(0,1.68fr) minmax(316px,1fr); gap: 2rem; align-items: center; padding-block: 2rem }
h1 { font: 500 clamp(2.1rem,3.5vw,3.55rem)/1.01 Georgia,serif; letter-spacing: -.05em }
h1 span { display: block; color: var(--green); font: 610 1.38em/1.03 system-ui,sans-serif; letter-spacing: -.065em }
.lead p { max-width: 55ch; margin-top: 1.1rem }
.split { border-left: 1px solid var(--line); padding-left: clamp(18px,2.4vw,36px); display: grid; grid-template-columns: 34% 1fr; gap: 1rem; align-items: center }
figcaption { grid-column: 1/-1 }
.ring { position: relative; display: grid; place-items: center }
.ring svg { width: 100%; transform: rotate(-90deg) }
.ring span { position: absolute; text-align: center; font-size: 1.42rem; font-weight: 660; line-height: 1.13 }
.ring small { display: block; font-weight: 450; font-size: .69rem }
.split ul { list-style: none; padding: 0 }
.split li { gap: 7px; font-size: .83rem; margin-block: 5px }
.split i { width: 9px; height: 9px; border-radius: 50%; flex: none }
.split strong { margin-left: auto; font-size: .98rem }
section { border-top: 2px solid var(--ink); padding-top: 1.1rem; margin-bottom: 2.25rem }
h2 { gap: 14px; margin-bottom: 1rem; flex-wrap: wrap; font-size: 1.47rem; letter-spacing: -.045em }
em { color: var(--green); font: 550 .98rem ui-monospace,monospace; letter-spacing: 0 }
h2 small { margin-left: auto }
.line { display: grid; grid-template-columns: 23% 12% 40% 14% 11%; align-items: center; border-bottom: 1px solid var(--line); padding: .78rem .9rem }
.line:not(.heads) { --fill: #6c7e88 }
.line.A { background: var(--pale); color: var(--green); --fill: #00735c }
.line.B { --fill: #5d64ac }
.line small { display: block; font-size: .78rem; margin-top: 2px }
.score { text-align: right }
.score small,.effort small,.measure small { display: none }
.heads { padding-block: .4rem }
.heads span:nth-last-child(-n+2) { text-align: right }
.measure { display: flex; align-items: center; gap: 1rem; justify-content: space-between; font-size: 1.08rem }
.measure strong { text-align: right; min-width: 7ch; max-width: 68% }
.track { display: block; background: #dbe4e7; height: 10px; flex: 1 }
.track i { display: block; height: 100%; background: var(--fill,#687d88) }
.note { padding: 1rem .9rem 0; font-size: .97rem }
.note strong { margin-right: .55rem; color: var(--green) }
.pair { display: grid; grid-template-columns: repeat(2,minmax(0,1fr)); gap: 1rem }
article { padding: 1.4rem; background: #f2f6f6; --highlight: #5d64ac }
article:first-child .trial:first-of-type { --fill: #00735c }
article + article { --highlight: #00735c }
h3 { font-size: 1.2rem; letter-spacing: -.03em }
article p { margin-top: .4rem; font-size: .91rem }
.trial { display: grid; grid-template-columns: 1fr minmax(0,auto) auto; gap: .4rem 1rem; align-items: baseline; font-size: .88rem; margin-top: 1.05rem }
.trial strong { font-size: 1.13rem }
.trial + .trial { --fill: var(--highlight) }
.trial .track { grid-column: 1/-1; height: 7px; background: #dce6e7 }
.trial + p { margin-top: 1.2rem; font-weight: 600; color: var(--ink) }
.fine { font-size: .83rem; margin: 1rem 0 2rem }
.pair { margin-bottom: -1rem }
.register p { max-width: 90ch }
.register .change { max-width: none; margin-top: 1.5rem; padding: .9rem; background: #f0effb; color: #424a83; font-size: .95rem }
.change strong { margin-right: .45rem }
table { border-collapse: collapse; width: 100%; margin-top: 1.15rem; table-layout: fixed; font-size: .88rem }
td,th { padding: .83rem .45rem; border-bottom: 1px solid var(--line); text-align: right }
table th:first-child { width: 11%; text-align: left }
table.named th:first-child { width: 19% }
table th:nth-child(2) { width: 19%; text-align: left }
table th:last-child { width: 29%; text-align: left }
table th strong,table th small,.work span,.task strong { display: block }
table th small { font-weight: 450; font-size: .8rem }
tbody tr:nth-child(odd) { background: #f4f7f7 }
td.work,.task { text-align: left }
.work span + span,.task { color: var(--slate) }
.eligible { color: var(--green) }
.blocked,.proof,.over { color: #9c440b }
.task strong { margin-bottom: .15rem }
footer { border-top: 1px solid var(--line); border-bottom: 0; padding: 1.2rem 0 0; font-size: .7rem }
@media screen and (max-width: 960px) {
  main { margin: 0 auto; padding-inline: 3vw }
  .lead { gap: 1rem; grid-template-columns: 1fr minmax(305px,42%) }
  .line { grid-template-columns: 25% 12% 35% 16% 12% }
  table { font-size: .82rem }
}
@media screen and (max-width: 780px) {
  main { padding: 1.2rem 5vw }
  .brand { font-size: 1.05rem }
  .brand svg { width: 32px }
  header p,header time { font-size: .74rem }
  .flags { font-size: .65rem; gap: .65rem }
  .flags span:last-child { margin-left: 0 }
  .lead,.pair { grid-template-columns: minmax(0,1fr) }
  .lead { padding-block: 1.4rem }
  .lead p { font-size: .92rem }
  .split { padding: 0; border: 0; max-width: 365px }
  .ring span { font-size: 1.12rem }
  .ring small { font-size: .62rem }
  h2 { font-size: 1.25rem; gap: 8px }
  h2 small { font-size: .65rem; margin-left: 0 }
  .line { padding: .7rem .55rem; grid-template-columns: 1fr 1fr 1fr; gap: .6rem; font-size: .92rem }
  .line > div:first-child,.measure { grid-column: 1/-1 }
  .line > div:first-child { display: flex; align-items: center; justify-content: space-between; gap: .6rem }
  .line > div:first-child small { text-align: right }
  .measure { grid-row: 2 }
  .heads { display: none }
  .score small,.effort small,.measure small { display: block; font-size: .72rem }
  .measure small { grid-column: 1/-1 }
  .measure { display: grid; grid-template-columns: 1fr auto; gap: 1px .8rem }
  .measure strong { max-width: none }
  .note { padding-inline: 0 }
  article { padding: 1rem }
  .trial { gap: .4rem .7rem }
  .trial strong { font-size: 1rem }
  table,tbody { display: block }
  thead { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%) }
  tbody tr { display: grid; grid-template-columns: repeat(3,minmax(0,1fr)); padding: .88rem; gap: .8rem; border-top: 1px solid var(--line) }
  td,th { border: 0; padding: 0; text-align: left }
  table th:first-child,table.named th:first-child,.task,.work { width: auto; grid-column: 1/-1 }
  td[data-label]::before { content: attr(data-label); display: block; font-size: .72rem; color: var(--slate); font-weight: 500 }
  footer { flex-wrap: wrap }
}
@page { size: A4; margin: 15mm }
@media print {
  :root { background: white; print-color-adjust: exact; -webkit-print-color-adjust: exact; font-size: 12px }
  main { width: 100%; margin: 0; padding: 1rem 0 0; box-shadow: none }
  .lead { grid-template-columns: minmax(0,1.5fr) minmax(225px,1fr); gap: 1rem }
  h1 { font-size: 3rem }
  .split { gap: .7rem; padding-left: 1rem }
  .split li { font-size: .88rem }
  .line { grid-template-columns: 25% 11% 36% 16% 12% }
  .register { break-before: page }
  tr,article,.line,footer { break-inside: avoid }
  thead { display: table-header-group }
  th,td { padding: .72rem .35rem }
  table { font-size: .9rem }
}
`;
