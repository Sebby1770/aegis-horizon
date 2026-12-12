export const $ = id => document.getElementById(id);
export const now = () => new Date().toISOString();
export const modes = { shared: "Shared service", isolated: "Isolated rollout", full: "Full launch", defer: "Defer" };
export const verdicts = { hold: "Hold the rollout", eligible: "Eligible for owner review", defer: "Defer the change" };
const format = new Intl.NumberFormat("en-US", { maximumFractionDigits: 6 });
export const num = value => Number.isFinite(value) ? format.format(value) : "Unknown";
export const when = date => new Date(date).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
export const range = (a, b) => a === b ? num(b) : num(a) + "–" + num(b);
export const pct = v => num(v) + "%";

export function element(tag, text, className) {
  const el = document.createElement(tag);
  if (text != null) el.textContent = text;
  if (className) el.className = className;
  return el;
}

export function button(label, fn, className) {
  const control = element("button", label, className);
  control.type = "button";
  control.addEventListener("click", fn);
  return control;
}

export function details(title, ...children) {
  const item = element("details");
  item.append(element("summary", title), ...children);
  return item;
}

export function facts(rows) {
  const list = element("dl", null, "facts");
  for (const [label, value] of rows) {
    const row = element("div");
    row.append(element("dt", label), element("dd", value));
    list.append(row);
  }
  return list;
}

export function table(headers, rows) {
  const view = element("table");
  const head = view.createTHead().insertRow();
  for (const title of headers) {
    const column = element("th", title);
    column.scope = "col";
    head.append(column);
  }
  const body = view.createTBody();
  for (const values of rows) {
    const row = body.insertRow();
    values.forEach((value, index) => {
      const cell = row.insertCell();
      cell.dataset.label = headers[index];
      cell.append(value instanceof Node ? value : String(value));
    });
  }
  return view;
}

export function notify(message = "") {
  $("notice").textContent = message;
  $("notice").hidden = !message;
  if (message) $("notice").scrollIntoView({ block: "nearest" });
}

export function download(name, data) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }));
  const link = element("a");
  link.href = url;
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export async function readFile(file) {
  if (!file || file.size > 2_000_000) throw new Error("Choose a JSON file under 2 MB.");
  try {
    return JSON.parse(await file.text());
  } catch {
    throw new Error("The file could not be read as JSON.");
  }
}

// Each ribbon represents only the unique requests in its cohort. The outer
// dial shows their union, so overlapping traffic is never counted twice.
export function drawExposure(s, result) {
  const canvas = $("path");
  const { width, height } = canvas.getBoundingClientRect();
  if (!width || !height) return;
  const ratio = window.devicePixelRatio || 1;
  canvas.width = Math.round(width * ratio);
  canvas.height = Math.round(height * ratio);
  if (result.exposurePct === null) return;
  const ctx = canvas.getContext("2d");
  ctx.scale(ratio, ratio);
  const compact = width < 465;
  const x = compact ? width * .78 : width * .8;
  const mid = height / 2;
  const radius = Math.min(width * .16, 77);
  const left = compact ? 16 : 28;
  const start = compact ? width * .36 : width * .32;
  const end = x - radius - 12;
  const mint = "#72efbd", amber = "#ffbe73", soft = "#a6bcce", ink = "#eaf7ff";
  const entire = result.exposurePct;
  const target = s.mode === "full" ? 100 : s.mode === "defer" ? 0 : s.rolloutPct;
  const extra = Math.max(0, entire - target);
  function label(text, px, py, size, color, align = "left", maxWidth = width) {
    ctx.fillStyle = color;
    ctx.font = "600 " + size + "px Inter, system-ui, sans-serif";
    ctx.textAlign = align;
    ctx.textBaseline = "middle";
    ctx.fillText(text, px, py, maxWidth);
  }
  function cohort(y, value, text, color, offset) {
    const tone = value ? color : "#6e869c";
    label(text, left, y - 11, compact ? 11 : 13, soft, "left", start - left - 8);
    label(pct(+value.toFixed(6)), left, y + 12, compact ? 16 : 20, tone, "left", start - left - 6);
    const thickness = value ? Math.max(6, Math.sqrt(value) * 4.1) : 1;
    ctx.beginPath();
    ctx.moveTo(start, y);
    ctx.bezierCurveTo(start + (end - start) * .42, y, end - (end - start) * .4, mid + offset, end, mid + offset);
    ctx.strokeStyle = tone;
    ctx.lineWidth = thickness;
    ctx.globalAlpha = value ? .21 : .4;
    ctx.stroke();
    ctx.globalAlpha = .95;
    ctx.setLineDash(value ? [] : [4, 5]);
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ctx.setLineDash([]);
    for (const [cx, cy] of [[start, y], [end, mid + offset]]) {
      ctx.fillStyle = tone;
      ctx.beginPath();
      ctx.arc(cx, cy, value ? 3.8 : 2, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  cohort(mid - 50, target, "Rollout", mint, -16);
  cohort(mid + 50, extra, compact ? "Spillover" : "Shared spillover", amber, 16);
  const arc = (a, b, color) => {
    ctx.beginPath();
    ctx.arc(x, mid, radius, (a / 50 - .5) * Math.PI, (b / 50 - .5) * Math.PI);
    ctx.strokeStyle = color;
    ctx.lineWidth = compact ? 8 : 12;
    ctx.stroke();
  };
  arc(0, 100, "#23374a");
  if (target) arc(0, target, mint);
  if (extra) arc(target, entire, amber);
  const caption = result.exposureMinPct !== entire ? "Upper bound" : "Exposed";
  label(pct(entire), x, mid - 7, compact ? 22 : 32, ink, "center", radius * 1.6);
  label(caption, x, mid + 18, compact ? 11 : 13, soft, "center", radius * 1.65);
}
