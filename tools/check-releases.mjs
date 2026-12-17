import { constants } from "node:fs";
import { open } from "node:fs/promises";
import { readFleet, validateFleet } from "../src/fleet-model.js";
import { evaluateScenario, MODEL_VERSION, timestamp } from "../src/release-model.js";

const LIMIT = 2_000_000;
const usage = "node tools/check-releases.mjs [--human] [--exercise [--as-of <ISO time>]] <file.json | ->";
const errors = {
  arguments: "Check the arguments. Run with --help for usage.",
  clock: "A time override needs --exercise and a valid ISO timestamp with a timezone.",
  input: "Cannot read the input. Use a regular JSON file or pipe JSON through standard input.",
  size: "Input exceeds 2,000,000 bytes.",
  json: "Expected valid UTF-8 JSON with unique keys.",
  schema: "Expected a complete scenario or a compatible portfolio of 1 to 12 valid, distinct releases.",
  origin: "Use --exercise for synthetic releases only. Operational releases always use the current time."
};

class Invalid extends Error {}

function options(args) {
  const parsed = { human: false, exercise: false };
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === "--exercise" && !parsed.exercise) parsed.exercise = true;
    else if (arg === "--human" && !parsed.human) parsed.human = true;
    else if (arg === "--as-of" && parsed.asOf === undefined) {
      parsed.asOf = args[++i];
      if (!timestamp(parsed.asOf)) throw new Invalid("clock");
    } else if (!parsed.file && (arg === "-" || !arg.startsWith("-"))) parsed.file = arg;
    else throw new Invalid("arguments");
  }
  if (!parsed.file) throw new Invalid("arguments");
  if (parsed.asOf && !parsed.exercise) throw new Invalid("clock");
  return parsed;
}

async function readBytes(path) {
  let file;
  try {
    if (path !== "-") {
      file = await open(path, constants.O_RDONLY | constants.O_NONBLOCK);
      const info = await file.stat();
      if (!info.isFile()) throw new Invalid("input");
      if (info.size > LIMIT) throw new Invalid("size");
    } else if (process.stdin.isTTY) throw new Invalid("input");
    const chunks = [];
    let size = 0;
    for await (const chunk of file ? file.createReadStream() : process.stdin) {
      size += chunk.length;
      if (size > LIMIT) throw new Invalid("size");
      chunks.push(chunk);
    }
    return Buffer.concat(chunks, size);
  } catch (error) {
    if (error instanceof Invalid) throw error;
    throw new Invalid("input");
  } finally {
    await file?.close();
  }
}

function parse(bytes) {
  try {
    const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    const data = JSON.parse(text);
    // JSON.parse accepts repeated properties and keeps only the last value.
    // Check object keys separately, including equivalent Unicode escapes.
    const objects = [];
    for (const [token, key, colon] of text.matchAll(/("(?:[^"\\]|\\.)*")\s*(:?)|[{}]/g)) {
      if (token === "{") objects.push(new Set());
      else if (token === "}") objects.pop();
      else if (colon) {
        const name = JSON.parse(key);
        const keys = objects.at(-1);
        if (keys.has(name)) throw new Invalid("json");
        keys.add(name);
      }
    }
    return data;
  } catch {
    throw new Invalid("json");
  }
}

// Input validation errors can contain user-provided names and keys. Even an
// evidence reason may include an observation ID. Only publish fixed codes.
const reasonCodes = [
  ["No failure allocation", "no_allocation"],
  ["Modeled failures exceed", "over_limit"],
  ["Confirm the overlap", "unknown_overlap"],
  ["The reliability source", "source_unavailable"],
  ["The reliability aggregate", "stale_window"],
  ["The release policy", "inactive_policy"],
  ["Exposure evidence", "scope_evidence"],
  ["Recovery evidence", "recovery_evidence"],
  ["The change is deferred", "deferred"]
];

function check(data, { exercise, asOf }) {
  const time = asOf ? new Date(asOf).toISOString() : new Date().toISOString();
  const bundle = data?.kind === "aegis-fleet";
  // Reject an operational time override before calling the evaluator.
  const inputs = bundle ? data.scenarios : [data];
  if (!Array.isArray(inputs) || inputs.some(s => typeof s?.synthetic !== "boolean")) throw new Invalid("schema");
  if (inputs.some(s => s.synthetic !== exercise)) throw new Invalid("origin");
  const releases = bundle ? readFleet(data, time) : validateFleet(inputs, time);
  const counts = { eligible: 0, hold: 0, defer: 0 };
  const results = releases.map((scenario, i) => {
    const { issues, status, impactMin, impact, cap, reasons } = evaluateScenario(scenario, time);
    if (issues.length || !Object.hasOwn(counts, status)) throw new Invalid("schema");
    counts[status]++;
    const flags = reasons.map(reason => reasonCodes.find(([prefix]) => reason.startsWith(prefix))?.[1] ?? "needs_review");
    return { index: i + 1, status, impactMin, impact, cap, flags };
  });
  return { version: 1, model: MODEL_VERSION, advisoryOnly: true, exercise, asOf: time, counts, results };
}

function summary({ asOf, exercise, counts, results }) {
  const format = n => n.toLocaleString("en-US");
  const lines = [
    (exercise ? "Synthetic exercise" : "Operational inputs") + " · " + asOf,
    counts.eligible + " eligible for owner review · " + counts.hold + " on hold · " + counts.defer + " deferred"
  ];
  for (const { index, status, impactMin, impact, cap, flags } of results) {
    const estimate = (impactMin === impact ? "" : format(impactMin) + "–") + format(impact);
    lines.push("#" + index + " " + status.toUpperCase() + " · " + estimate + " modeled failures · " +
      format(cap) + " limit" + flags.map(code => " · " + code.replaceAll("_", " ")).join(""));
  }
  lines.push("Advisory only. The release owner makes the decision.");
  return lines.join("\n");
}

const args = process.argv.slice(2);
if (args.length === 1 && args[0] === "--help") {
  console.log(usage + "\nRead-only. Exit 0 for all eligible, 1 for hold or defer, 2 for invalid input.\nSee docs/check-releases.md.");
} else {
  try {
    const opts = options(args);
    const report = check(parse(await readBytes(opts.file)), opts);
    console.log(opts.human ? summary(report) : JSON.stringify(report));
    process.exitCode = report.counts.eligible === report.results.length ? 0 : 1;
  } catch (error) {
    const code = error instanceof Invalid ? error.message : "schema";
    console.error(args.includes("--human") ? errors[code] : JSON.stringify({ error: code, message: errors[code] }));
    process.exitCode = 2;
  }
}
