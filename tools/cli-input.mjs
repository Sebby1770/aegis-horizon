import { constants } from "node:fs";
import { open } from "node:fs/promises";
import { timestamp } from "../src/release-model.js";

const LIMIT = 2_000_000;
const errors = {
  arguments: "Check the arguments. Run with --help for usage.",
  clock: "A time override needs --exercise and a valid ISO timestamp with a timezone.",
  input: "Cannot read the input. Use a regular JSON file or pipe JSON through standard input.",
  size: "Input exceeds 2,000,000 bytes.",
  json: "Expected valid UTF-8 JSON with unique keys.",
  schema: "Expected a complete scenario or a compatible portfolio of 1 to 12 valid, distinct releases.",
  origin: "Use --exercise for synthetic releases only. Operational releases always use the current time."
};

export class Invalid extends Error {}

export function options(args, { flags = [], numbers = {} } = {}) {
  const parsed = { human: false, exercise: false };
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === "--exercise" && !parsed.exercise) parsed.exercise = true;
    else if (arg === "--human" && !parsed.human) parsed.human = true;
    else if (arg === "--as-of" && parsed.asOf === undefined) {
      parsed.asOf = args[++i];
      if (!timestamp(parsed.asOf)) throw new Invalid("clock");
    } else if (flags.includes(arg) && !Object.hasOwn(parsed, arg)) {
      parsed[arg] = true;
    } else if (Object.hasOwn(numbers, arg) && !Object.hasOwn(parsed, arg)) {
      const raw = args[++i];
      if (!/^(0|[1-9][0-9]*)$/.test(raw) || Number(raw) > numbers[arg]) throw new Invalid("arguments");
      parsed[arg] = Number(raw);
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

export async function readInput(path) {
  return parse(await readBytes(path));
}

export function checkOrigin(inputs, exercise) {
  if (!Array.isArray(inputs) || inputs.some(s => typeof s?.synthetic !== "boolean")) throw new Invalid("schema");
  if (inputs.some(s => s.synthetic !== exercise)) throw new Invalid("origin");
}

export function reportError(error, args, overrides = {}) {
  const code = error instanceof Invalid ? error.message : "schema";
  const message = overrides[code] ?? errors[code];
  console.error(args.includes("--human") ? message : JSON.stringify({ error: code, message }));
  process.exitCode = 2;
}
