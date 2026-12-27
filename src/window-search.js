import { MAX_DAYS, releaseChoices, withinLimit } from "./fleet-model.js";
import { waveConflict, waveEntry, waveWindow } from "./launch-waves.js";

export function reviewDefaults(days = 8) {
  return { days, delay: 15, minutes: 30, slots: 3, parallel: 2, requireLimits: true, maxFailures: null };
}

// A frontier belongs to one fixed set of releases with the same role (reviewed
// by a particular slot, together in a slot, or outside the schedule). A more
// expensive allocation is useful only when it strictly reduces total failures.
// There are at most 37 effort levels, from 0 to 72 days in two-day steps.
function keep(points, days, impact, code) {
  let i = 0;
  while (i < points.length && points[i].days < days) i++;
  if (i && points[i - 1].impact <= impact) return false;
  if (points[i]?.days === days && points[i].impact <= impact) return false;
  let end = i;
  while (end < points.length && points[end].impact >= impact) end++;
  points.splice(i, end - i, { days, impact, code });
  return true;
}

// Each menu has up to four entries. Store its index in two bits per release.
// Joining disjoint sets can then recover all twelve actions in one integer.
function combine(into, left, right) {
  for (const a of left) {
    for (const b of right) keep(into, a.days + b.days, a.impact + b.impact, a.code | b.code);
  }
}

const empty = { days: 0, impact: 0, code: 0 };

// An unscheduled release still contributes both effort and failures. Cache
// every subset's options so a cheap schedule cannot hide an expensive tail.
function outsideCosts(choices) {
  const size = 1 << choices.length;
  const outside = [[empty]];
  for (let mask = 1; mask < size; mask++) {
    const bit = mask & -mask;
    const index = 31 - Math.clz32(bit);
    outside[mask] = [];
    combine(outside[mask], outside[mask ^ bit], choices[index]);
  }
  return outside;
}

function slotGroups(choices, window) {
  const { parallel, slots } = window;
  const size = 1 << choices.length;
  const groups = Array.from({ length: slots + 1 }, () => Array(size));
  // Isolation can remove a conflict. Check each action pair once before
  // enumerating groups, including changes to scope and evidence deadlines.
  const candidates = choices.map(menu => menu.filter(item => item.entry.lastSlot));
  const earlier = [];
  for (const menu of candidates) {
    for (const item of menu) {
      item.conflicts = new Set(earlier.filter(other => waveConflict(item.entry, other.entry)));
    }
    earlier.push(...menu);
  }

  const picked = [];
  function visit(from, mask, lastSlot, days, impact, code) {
    for (let i = from; i < candidates.length; i++) {
      for (const item of candidates[i]) {
        if (picked.some(other => item.conflicts.has(other))) continue;
        const limit = Math.min(lastSlot, item.entry.lastSlot);
        const set = mask | (1 << i);
        const d = days + item.days, loss = impact + item.impact, actions = code | item.code;
        keep(groups[limit][set] ??= [], d, loss, actions);
        if (picked.length + 1 < parallel) {
          picked.push(item);
          visit(i + 1, set, limit, d, loss, actions);
          picked.pop();
        }
      }
    }
  }
  visit(0, 0, slots, 0, 0, 0);

  // Each eligible action remains continuously valid through its last slot.
  // Move groups that work later into every earlier slot they can also use.
  for (let slot = slots - 1; slot > 0; slot--) {
    for (let mask = 1; mask < size; mask++) {
      const later = groups[slot + 1][mask];
      if (!later) continue;
      const here = groups[slot][mask];
      if (!here) groups[slot][mask] = later;
      else for (const p of later) keep(here, p.days, p.impact, p.code);
    }
  }
  return groups;
}

// A prefix that costs no more, loses no more requests and finishes no later
// can take every remaining slot used by its rival. Only extend new tradeoffs.
function extend(previous, groups, seen, capped) {
  const next = Array(previous.length);
  const losses = new Float64Array(MAX_DAYS + 1);
  const codes = new Uint32Array(MAX_DAYS + 1);
  for (let mask = 1; mask < next.length; mask++) {
    losses.fill(Infinity);
    for (let group = mask; group; group = (group - 1) & mask) {
      const prefix = previous[mask ^ group];
      if (!prefix || !groups[group]) continue;
      for (const a of prefix) {
        for (const b of groups[group]) {
          const days = a.days + b.days, impact = a.impact + b.impact;
          if (impact >= losses[days]) continue;
          losses[days] = impact;
          codes[days] = a.code | b.code;
        }
      }
    }
    let lowest = Infinity;
    for (let days = 0; days <= MAX_DAYS; days++) {
      if (losses[days] >= lowest) continue;
      lowest = losses[days];
      if (keep(seen[mask] ??= [], days, lowest, codes[days])) {
        (next[mask] ??= []).push({ days, impact: lowest, code: codes[days] });
      }
      // Without an aggregate limit, spending extra on an identical reviewed
      // subset can never win the effort tie-breaker.
      if (!capped) break;
    }
  }
  return next;
}

function search(menus, choices, window, ceiling, rowsBySlots) {
  const size = 1 << choices.length;
  const counts = new Uint8Array(size);
  for (let i = 1; i < size; i++) counts[i] = 1 + counts[i & (i - 1)];
  const outside = outsideCosts(choices);
  const groups = slotGroups(choices, window);
  const seen = Array(size);
  let layer = Array(size);
  layer[0] = [empty];
  let rows = Array(menus.length + 1).fill(null);

  for (let slot = 0; slot <= window.slots; slot++) {
    if (slot && layer.some(Boolean)) layer = extend(layer, groups[slot], seen, Number.isFinite(ceiling));
    for (let mask = 0; mask < size; mask++) {
      if (!layer[mask]) continue;
      const count = counts[mask];
      // Fill in every release outside this schedule. Try the cheapest
      // completion that holds the portfolio under the overall failure limit.
      for (const prefix of layer[mask]) {
        for (const tail of outside[(size - 1) ^ mask]) {
          const days = prefix.days + tail.days, impact = prefix.impact + tail.impact;
          if (impact > ceiling) continue;
          const prior = rows[count];
          if (!prior || days < prior.days || (days === prior.days && impact < prior.impact)) {
            const code = prefix.code | tail.code;
            const actions = menus.map((menu, i) => menu[(code >> (2 * i)) & 3].option.id);
            rows[count] = { count, days, impact, slots: slot, actions };
          }
          break;
        }
      }
    }
    if (slot) rowsBySlots[slot] = rows;
    rows = rows.slice();
  }
}

// Each row prices a minimum number of reviews. The same actions might
// schedule more than the requested minimum. Re-run planWaves for real times.
export function windowSearch(scenarios, asOf, input = {}) {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new TypeError("Provide review window options.");
  const request = { ...reviewDefaults(), ...input };
  const { days, locked = [], requireLimits, maxFailures } = request;
  if (!Number.isInteger(days) || days < 0 || days > MAX_DAYS) throw new RangeError("Choose 0 to " + MAX_DAYS + " whole engineer-days.");
  if (typeof requireLimits !== "boolean") throw new TypeError("Choose whether every active release must fit its limit.");
  if (maxFailures !== null && (!Number.isSafeInteger(maxFailures) || maxFailures < 0)) {
    throw new RangeError("Choose a nonnegative whole failure ceiling or leave it unset.");
  }
  const window = waveWindow(scenarios, asOf, request);
  const { delay, minutes, parallel, slots } = window;
  if (!Array.isArray(locked)) throw new TypeError("Provide a list of locked release indices.");
  const options = { delay, minutes, parallel, slots, days, locked: [...locked], requireLimits, maxFailures };
  const menus = releaseChoices(scenarios, asOf, options.locked);
  const blocked = [];
  const choices = menus.map((menu, i) => {
    const items = menu.map(({ proposed, projected, option }, id) => ({
      days: option.days, impact: projected.impact, code: id << (2 * i),
      fits: projected.status === "defer" || withinLimit(projected),
      entry: waveEntry(proposed, projected, i, window)
    }));
    if (!items.some(item => item.fits)) blocked.push(i);
    return requireLimits ? items.filter(item => item.fits) : items;
  });
  const floorImpact = requireLimits && blocked.length ? null :
    choices.reduce((sum, items) => sum + Math.min(...items.map(item => item.impact)), 0);
  const ceiling = maxFailures ?? Infinity;
  const rowsBySlots = [null];
  if (floorImpact !== null && floorImpact <= ceiling) search(menus, choices, window, ceiling, rowsBySlots);
  else for (let slot = 1; slot <= slots; slot++) rowsBySlots.push(Array(menus.length + 1).fill(null));
  const rows = rowsBySlots[slots];
  const bySlots = rowsBySlots.map(list => list?.findLast(row => row && row.days <= days) ?? null);
  const maximum = rows.findLast(row => row) ?? null;
  return { options, rows, best: bySlots[slots], maximum, blocked, floorImpact, bySlots, rowsBySlots };
}
