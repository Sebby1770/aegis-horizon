import { evaluateScenario } from "./release-model.js";
import { button, details, element, num, pct, range, verdicts } from "./review-view.js";

const SCALE = 1_000_000;
const ticks = minutes => Math.round(minutes * SCALE);
const minutes = time => time / SCALE;
const bounds = (value, min, max) => Math.min(max, Math.max(min, value));
const clock = value => "T" + (value < 0 ? "−" : "+") + num(Math.abs(value)) + " min";
const failures = result => range(result.impactMin, result.impact);
const short = new Intl.NumberFormat("en-US", { notation: "compact", maximumSignificantDigits: 3 });

// Use whole micro-minutes for exact additions and the existing evaluator for
// all failure counts. The source evidence stays scoped to the reviewed case.
export function rehearseRollout(scenario, result, timing = {}) {
  if (!result || result.impact == null || scenario.mode === "defer") return null;
  const reviewed = ticks(scenario.recoveryMin);
  const execution = Math.max(1, Math.round(reviewed / 5));
  const ramp = Math.min(2 * SCALE, execution);
  const maximum = Math.min(ticks(525600), reviewed * 2) - execution;
  const delay = (value, fallback) => {
    if (value === undefined) return fallback;
    if (!Number.isFinite(value) || value < 0 || minutes(ticks(value)) !== value) throw new RangeError("Invalid response delay.");
    return ticks(value);
  };
  const detection = delay(timing.detection, Math.round(reviewed / 5));
  const wait = delay(timing.wait, Math.max(0, reviewed - execution - detection));
  if (detection + wait > maximum) throw new RangeError("Response exceeds the exercise duration.");
  const rollback = detection + wait;
  const total = rollback + execution;
  const end = Math.max(total, reviewed);
  const evaluate = time => time === reviewed ? result :
    evaluateScenario({ ...scenario, recoveryMin: minutes(time) }, result.asOf);
  const projected = evaluate(total);
  const events = [
    ["Ramp", -ramp], ["Fault", 0], ["Detected", detection], ["Rollback", rollback], ["Restored", total]
  ].map(([label, time]) => ({ label, minute: minutes(time) }));

  // A real-valued crossing can round to an input just over the allocation.
  // Test the rounded candidate with the evaluator before offering it to users.
  let safe = result.allowedRecoveryMin == null ? Infinity : ticks(result.allowedRecoveryMin);
  if (safe > execution + maximum) safe = Infinity;
  if (safe > 0 && Number.isFinite(safe) && evaluate(safe).impact > result.cap) safe--;
  const latest = result.cap === 0 || safe < execution ? null : minutes(safe - execution);

  function at(minute) {
    if (!Number.isFinite(minute)) throw new RangeError("Invalid replay time.");
    const time = bounds(ticks(minute), -ramp, end);
    const { impact, impactMin } = time <= 0 ? { impact: 0, impactMin: 0 } :
      time >= total ? projected : evaluate(time);
    const phase = time < 0 ? 0 : time < detection ? 1 : time < rollback ? 2 : time < total ? 3 : 4;
    return {
      minute: minutes(time), phase, impact, impactMin,
      headroom: result.cap - impact,
      exposurePct: phase === 4 ? 0 : result.exposurePct * Math.min(1, 1 + time / ramp),
      exposureMinPct: phase === 4 ? 0 : result.exposureMinPct * Math.min(1, 1 + time / ramp)
    };
  }

  return {
    detection: minutes(detection), wait: minutes(wait), execution: minutes(execution),
    rollback: minutes(rollback), total: minutes(total), maximum: minutes(maximum),
    start: minutes(-ramp), end: minutes(end), projected, latest, events, at
  };
}

function svg(name, attrs, text) {
  const el = document.createElementNS("http://www.w3.org/2000/svg", name);
  for (const [key, value] of Object.entries(attrs)) el.setAttribute(key, value);
  if (text != null) el.textContent = text;
  return el;
}

// Draw the complete reference and trial once. Only the playhead, marker and
// elapsed area move when the clock advances.
function chart(plot, trial, reviewed, recovery) {
  const w = plot.clientWidth;
  if (!w) return null;
  const left = 59, right = w - 17, top = 22, bottom = 190;
  const { projected, start, end, total } = trial;
  const { cap } = reviewed;
  const peak = Math.max(reviewed.impact, projected.impact, 1);
  // Don't flatten a small incident against an allocation many orders larger.
  const showCap = cap <= peak * 1.7;
  const target = Math.max(peak, showCap ? cap : 0) / 4;
  const scale = 10 ** Math.floor(Math.log10(target));
  const step = Math.ceil([1, 1.25, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10].find(n => n * scale >= target) * scale);
  const max = step * 4;
  const x = minute => left + (minute - start) / (end - start) * (right - left);
  const y = count => bottom - count / max * (bottom - top);
  const line = (x1, y1, x2, y2, style) => svg("line", { x1, y1, x2, y2, class: style });
  const label = (a, b, text, anchor = "middle", style = "rr-axis") =>
    svg("text", { x: a, y: b, "text-anchor": anchor, class: style }, text);
  const path = (duration, count) => [[left, bottom], [x(0), bottom], [x(duration), y(count)], [right, y(count)]];
  const area = points => svg("polygon", { points: points.join(" "), class: "rr-area" });
  plot.setAttribute("viewBox", "0 0 " + w + " 220");
  plot.replaceChildren();
  if (showCap) plot.append(svg("rect", { x: left, y: top, width: right - left, height: y(cap) - top, class: "rr-risk" }));
  const n = Math.min(4, max);
  for (let i = 0; i <= n; i++) {
    const amount = Math.round(max * i / n);
    plot.append(line(left, y(amount), right, y(amount), "rr-grid"));
    if (!showCap || Math.abs(y(amount) - y(cap)) > 15) {
      plot.append(label(left - 8, y(amount) + 4, short.format(amount), "end"));
    }
  }
  const steps = w > 520 ? 5 : w > 365 ? 3 : 2;
  for (let i = 0; i <= steps; i++) {
    const t = i / steps * end;
    plot.append(line(x(t), top, x(t), bottom, "rr-grid"));
    const value = short.format(end < 0.001 ? t * SCALE : t);
    plot.append(label(x(t), bottom + 21, value, i === steps ? "end" : "middle"));
  }
  const fill = area([]);
  const track = svg("polyline", { points: path(total, projected.impact).join(" "), class: "rr-trial" });
  if (projected.impactMin !== projected.impact) {
    const band = area(path(total, projected.impact).concat(path(total, projected.impactMin).reverse()));
    band.setAttribute("class", "rr-band");
    plot.append(band);
  }
  if (showCap) {
    plot.append(line(left, y(cap), right, y(cap), "rr-cap"),
      label(left - 8, y(cap) + 4, short.format(cap), "end", "rr-limit"));
  }
  plot.append(fill, track);
  if (total !== recovery) {
    plot.append(svg("polyline", { points: path(recovery, reviewed.impact).join(" "), class: "rr-original" }));
  }
  // On narrow screens the event buttons below provide the labels. Merge
  // coincident markers when detection and rollback happen together.
  let previousX = left - 25;
  for (const { minute, label: name } of trial.events.slice(1, 4)) {
    const at = x(minute);
    if (at - previousX < 10 || right - at < 10) continue;
    const height = y(trial.at(minute).impact);
    plot.append(line(at, top, at, height, "rr-guide"),
      svg("circle", { cx: at, cy: height, r: 3.5, class: "rr-event-dot" }));
    if (w >= 460 && at - previousX > 72 && at < right - 32) {
      plot.append(label(at, 14, name, "middle", "rr-event-label"));
    }
    previousX = at;
  }
  const cursor = line(0, top - 4, 0, bottom + 4, "rr-cursor");
  const marker = svg("circle", { r: 5.4, class: "rr-marker" });
  plot.append(cursor, marker);
  return frame => {
    const t = x(frame.minute);
    cursor.setAttribute("x1", t);
    cursor.setAttribute("x2", t);
    marker.setAttribute("cx", t);
    marker.setAttribute("cy", y(frame.impact));
    const points = [[left, bottom], [x(0), bottom]];
    if (frame.minute > total) points.push([x(total), y(projected.impact)]);
    points.push([t, y(frame.impact)], [t, bottom]);
    fill.setAttribute("points", points.join(" "));
  };
}

function group(style, ...items) {
  const node = element("div", null, style);
  node.append(...items);
  return node;
}

function slider(label, onInput) {
  const control = element("input");
  control.type = "range";
  control.setAttribute("aria-label", label);
  control.addEventListener("input", () => onInput(minutes(ticks(+control.value))));
  return control;
}

function delayField(name, update) {
  const label = element("label", null, "rr-delay");
  const output = element("output");
  const control = slider(name, update);
  label.append(group("rr-row", element("span", name), output), control);
  return {
    label,
    show(value, max) {
      control.min = 0;
      control.max = max;
      control.disabled = max === 0;
      // Match keyboard increments to the scale, preserving fractional limits.
      const step = [60, 10, 1, 0.25, 0.125, 0.01, 0.001, 0.0001, 0.00001, 0.000001]
        .find(s => max >= s * 50 && ticks(value) % ticks(s) === 0 && ticks(max) % ticks(s) === 0);
      control.step = step ?? "any";
      control.value = value;
      output.textContent = num(value) + " min";
      control.setAttribute("aria-valuetext", output.textContent);
    }
  };
}

function outcome(impact, cap) {
  if (!cap) return "No allocation";
  if (impact === cap) return "At the limit";
  return num(Math.abs(impact - cap)) + (impact > cap ? " over limit" : " below limit");
}

export function createRolloutReplay(container) {
  let scenario, reviewed, trial, frame, paint;
  let playing = false;
  let animation;
  let source;
  const heading = element("h2", "Rollout replay");
  const description = element("p", "Hypothetical fault · no production actions", "sub");
  const empty = element("p", "", "rr-empty");
  const time = element("strong", null, "rr-clock");
  const count = element("strong", null, "rr-count");
  const balance = element("span", null, "rr-balance");
  const phaseLabel = element("span", null, "rr-phase");
  const play = button("Play", toggle, "primary rr-play");
  const progress = slider("Replay time in minutes from fault", value => seek(value));
  const plot = svg("svg", { class: "rr-plot", "aria-hidden": "true" });
  const trialLabel = element("span", null, "rr-key rr-mint");
  const reviewLabel = element("span", null, "rr-key rr-cyan");
  const limitLabel = element("span", null, "rr-key rr-amber");
  const legend = group("rr-legend", trialLabel, reviewLabel, limitLabel);
  const axis = element("span", null, "rr-axis-name");
  const events = group("rr-events");
  events.setAttribute("role", "group");
  events.setAttribute("aria-label", "Jump to an event");
  const exposure = element("span", null, "sub");
  const prompt = element("span", null, "sub");
  const respond = button("Roll back here", () => {
    adjust(trial.detection, minutes(ticks(frame.minute) - ticks(trial.detection)));
  }, "rr-here");
  const chartCard = group("rr-chart",
    group("rr-row", element("span", "Cumulative failed requests", "eyebrow"), phaseLabel),
    group("rr-row", group("rr-total", count, balance), time),
    legend, plot, axis,
    group("rr-player", play, progress), events,
    group("rr-row rr-response", group("rr-context", exposure, prompt), respond)
  );
  const detectInput = delayField("Detection delay", value => adjust(value, trial.wait));
  const waitInput = delayField("Wait after detection", value => adjust(trial.detection, value));
  const execution = element("strong");
  const latest = element("p", null, "rr-latest");
  const reset = button("Reset timing", () => adjust(), "link");
  const immediate = button("Roll back at detection", () => adjust(trial.detection, 0));
  const boundary = button("Test budget limit", () => {
    const detect = Math.min(trial.detection, trial.latest);
    adjust(detect, minutes(ticks(trial.latest) - ticks(detect)));
  });
  const finish = element("span", null, "eyebrow");
  const final = element("strong");
  const delta = element("span");
  const verdict = element("p", null, "rr-verdict");
  const outcomeCard = group("rr-outcome", finish, final, delta, verdict);
  outcomeCard.setAttribute("role", "status");
  const controls = group("rr-controls",
    group("rr-row", element("h3", "Response timing"), reset),
    detectInput.label, waitInput.label,
    group("rr-row rr-execution", element("span", "Rollback duration"), execution),
    latest, group("rr-presets", immediate, boundary), outcomeCard
  );
  const inputs = element("p");
  const uncertainty = element("p");
  const explanation = details("How this rehearsal works", inputs, uncertainty,
    element("p", "The fault starts after an illustrative healthy ramp. Exposed traffic fails at a constant rate through detection, the decision wait and rollback execution. Recovery stops additional failures instantly. The shaded region above the limit marks an overrun."),
    element("p", "By default, detection takes about 20% of the reviewed recovery time and the decision wait takes 60%. Rollback execution takes the remainder and stays fixed. Total duration can reach twice the reviewed time, up to one year."),
    element("p", "The chart connects cumulative estimates. Counts round up to whole requests. The review checks use the original evidence. Testing a faster response cannot certify it or change the source plan.")
  );
  const panel = group("rr-panel", group("rr-layout", chartCard, controls), explanation);
  container.classList.add("rr-replay");
  container.replaceChildren(group("rr-row rr-heading", heading, description), empty, panel);

  function pause() {
    playing = false;
    cancelAnimationFrame(animation);
    play.textContent = "Play";
  }

  function toggle() {
    if (playing) return pause();
    if (frame.minute >= trial.end) show(trial.start);
    const initial = frame.minute;
    const began = performance.now();
    let previous = -Infinity;
    playing = true;
    play.textContent = "Pause";
    function tick(at) {
      if (!playing || document.hidden || !container.getClientRects().length) return pause();
      if (at - previous < 50) {
        animation = requestAnimationFrame(tick);
        return;
      }
      previous = at;
      const next = initial + (trial.end - trial.start) * Math.max(0, at - began) / 15000;
      show(next);
      if (frame.minute === trial.end) pause();
      else animation = requestAnimationFrame(tick);
    }
    animation = requestAnimationFrame(tick);
  }

  function seek(value) {
    pause();
    show(value);
  }

  function show(value) {
    frame = trial.at(value);
    const { minute, phase, headroom } = frame;
    const name = trial.events[phase].label;
    count.textContent = failures(frame);
    time.textContent = clock(minute);
    balance.textContent = outcome(frame.impact, reviewed.cap);
    balance.classList.toggle("rr-warning", headroom < 0 || !reviewed.cap);
    phaseLabel.textContent = name;
    phaseLabel.classList.toggle("rr-warning", phase > 0 && phase < 4);
    exposure.textContent = range(frame.exposureMinPct, frame.exposurePct) + "% exposed to this fault";
    progress.value = minute;
    progress.setAttribute("aria-valuetext", clock(minute) + " · " + name + " · " + failures(frame) + " failed requests");
    prompt.textContent = [
      "Traffic rises before the fault.",
      "Waiting for the first alert.",
      "Try rolling back at this point.",
      "Failures continue until recovery.",
      trial.wait ? "Jump to Detected to try an earlier rollback." : "Rollback started at detection."
    ][phase];
    respond.disabled = minute < trial.detection || minute >= trial.rollback;
    for (const [i, entry] of Array.from(events.children).entries()) {
      if (i === phase) entry.setAttribute("aria-current", "step");
      else entry.removeAttribute("aria-current");
    }
    paint?.(frame);
  }

  function repaint() {
    if (!trial) return;
    paint = chart(plot, trial, reviewed, scenario.recoveryMin);
    if (frame) paint?.(frame);
  }
  new ResizeObserver(repaint).observe(plot);

  function adjust(detection, wait) {
    pause();
    trial = rehearseRollout(scenario, reviewed, { detection, wait });
    const { start, end, total, projected, maximum, latest: last } = trial;
    const changed = total !== scenario.recoveryMin;
    progress.min = start;
    progress.max = end;
    progress.step = "any";
    detectInput.show(trial.detection, minutes(ticks(maximum) - ticks(trial.wait)));
    waitInput.show(trial.wait, minutes(ticks(maximum) - ticks(trial.detection)));
    execution.textContent = num(trial.execution) + " min";
    latest.textContent = !reviewed.cap ? "No failure allocation remains." :
      last == null ? "Rollback alone takes longer than the budget allows." :
      !Number.isFinite(last) ? "The budget covers every duration in this exercise." :
      "Start rollback by " + clock(last) + " to stay within the limit.";
    immediate.disabled = !trial.wait;
    boundary.disabled = last == null || last >= trial.rollback;
    trialLabel.textContent = (changed ? "Trial " : "Reviewed ") + failures(projected);
    reviewLabel.hidden = !changed;
    reviewLabel.textContent = "Reviewed " + failures(reviewed);
    limitLabel.textContent = "Limit " + num(reviewed.cap) + (reviewed.cap > Math.max(projected.impact, reviewed.impact, 1) * 1.7 ? " ↑" : "");
    axis.textContent = (end < 0.001 ? "Micro-minutes" : "Minutes") + " from fault";
    const difference = reviewed.impact - projected.impact;
    finish.textContent = "At recovery · " + num(total) + " min";
    final.textContent = failures(projected) + " failures";
    delta.textContent = !difference ? "Same upper bound as reviewed" :
      num(Math.abs(difference)) + (difference > 0 ? " fewer" : " more") + " at the upper bound";
    delta.classList.toggle("rr-warning", difference < 0);
    const numericFit = reviewed.cap && projected.impact <= reviewed.cap;
    verdict.textContent = outcome(projected.impact, reviewed.cap) + " · " + verdicts[projected.status] +
      (numericFit && projected.reasons.length ? ". " + projected.reasons[0] : "");
    verdict.classList.toggle("rr-warning", projected.status === "hold");
    events.replaceChildren(...trial.events.map(event => {
      const item = button(event.label, () => seek(event.minute));
      item.append(element("small", clock(event.minute)));
      return item;
    }));
    inputs.textContent = num(scenario.rpm) + " requests/min × " + range(reviewed.exposureMinPct, reviewed.exposurePct) +
      "% exposed × " + pct(scenario.failurePct) + " failure × " + num(total) + " min = " +
      failures(projected) + " failed requests. The reviewed duration is " + num(scenario.recoveryMin) + " min.";
    uncertainty.hidden = reviewed.exposureMinPct === reviewed.exposurePct;
    uncertainty.textContent = "Overlap is unknown. The band shows the possible range. The chart line, budget alerts and differences use the upper bound.";
    repaint();
    show(total);
  }

  function render(next, result) {
    const key = JSON.stringify([next, result.status, result.reasons, result.evidence.map(row => row.status)]);
    if (key === source) return;
    pause();
    source = key;
    scenario = next;
    reviewed = result;
    trial = frame = paint = null;
    empty.hidden = result.impact != null && scenario.mode !== "defer";
    panel.hidden = !empty.hidden;
    if (panel.hidden) {
      empty.textContent = result.impact == null ? "Complete the release inputs before rehearsing a rollback." :
        "This change is deferred. There is no active rollout to rehearse.";
      return;
    }
    adjust();
  }

  return { render, pause };
}
