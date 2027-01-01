// Reading a recorded run (contract.md, section 4): its requests, its conversations, and the blocks of text in them, with
// the way from a piece of text to the tokens that carry it. Nothing here interprets a value.

import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { taskOf } from "../tasks/tasks.mjs";

export const readJson = (file) => JSON.parse(readFileSync(file, "utf8"));
export const readLines = (file) => readFileSync(file, "utf8").split("\n").filter((line) => line.trim()).map((line) => JSON.parse(line));

export function write(file, text) {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text);
}
export const writeJson = (file, value) => write(file, `${JSON.stringify(value, null, 2)}\n`);
export const writeLines = (file, values) => write(file, values.map((value) => `${JSON.stringify(value)}\n`).join(""));

export const requestFolder = (n) => String(n).padStart(4, "0");

/** Whether a name, `run-N` or a file of that run, is of a run above the limit `until`; none is without a limit. */
export const isBeyond = (name, until = Infinity) => Number(/^run-(\d+)(?!\d)/.exec(name)?.[1] ?? 0) > until;

/** Every run of a batch, in the order of their numbers, as runs of `task`: Pong, unless another is given. Of the runs above `until` nothing is opened. */
export function openBatch(folder, task, until) {
  const names = readdirSync(folder).filter((name) => /^run-\d+$/.test(name) && !isBeyond(name, until));
  if (!names.length) throw new Error(`No run-N folder in ${folder}${until === undefined ? "" : ` up to run ${until}`}`);
  return names.sort((a, b) => a.slice(4) - b.slice(4)).map((name) => openRun(join(folder, name), task));
}

/** A run of a task and its chat requests, each with the messages it sent, its parent, and the root of its conversation. */
export function openRun(folder, task = taskOf("pong")) {
  const requests = readLines(join(folder, "requests.jsonl"))
    .map((line) => ({ ...line, folder: join(folder, "requests", requestFolder(line.n)) }))
    .filter((request) => /chat\/completions$/.test(request.path.split("?")[0]) && existsSync(join(request.folder, "request.json")))
    .sort((a, b) => a.n - b.n);
  const byNumber = new Map();
  for (const request of requests) {
    request.body = readJson(join(request.folder, "request.json"));
    request.parent = byNumber.get(request.extends) ?? null;
    request.root = request.parent?.root ?? request;
    byNumber.set(request.n, request);
  }
  return { name: basename(folder), folder, task, requests, byNumber };
}

const generatedCache = new WeakMap();
/** The generated tokens of a request, without their alternatives; empty when the reply left no records. */
export function generatedOf(request) {
  if (!generatedCache.has(request)) generatedCache.set(request, readTokens(join(request.folder, "generated.jsonl")).map(({ top, ...token }) => token));
  return generatedCache.get(request);
}
export const generatedWithTop = (request) => readTokens(join(request.folder, "generated.jsonl"));
/** The read tokens of a request; not kept, since a prompt repeats the whole conversation. */
export const promptOf = (request) => readTokens(join(request.folder, "prompt.jsonl"));
const readTokens = (file) => (existsSync(file) ? readLines(file) : []);

/** Tokens as one run of bytes, with the way back: `span(from, to)` gives the tokens that cover those bytes. */
export function joinTokens(tokens) {
  const bytes = Buffer.concat(tokens.map((token) => Buffer.from(token.bytes)));
  const starts = new Array(tokens.length + 1).fill(0);
  tokens.forEach((token, index) => (starts[index + 1] = starts[index] + token.bytes.length));
  const tokenAt = (byte) => {
    let low = 0;
    let high = tokens.length - 1;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (starts[middle + 1] > byte) high = middle;
      else low = middle + 1;
    }
    return low;
  };
  return { bytes, starts, tokenAt, span: (from, to) => (to > from ? { start: tokenAt(from), end: tokenAt(to - 1) + 1 } : null) };
}

/** The stretches of a reply with one phase, in order; the end token is left out. */
export function segmentsOf(tokens) {
  const segments = [];
  const seen = {};
  tokens.forEach((token, index) => {
    const last = segments.at(-1);
    if (last?.phase === token.phase) last.end = index + 1;
    else {
      seen[token.phase] = (seen[token.phase] ?? 0) + 1;
      segments.push({ phase: token.phase, start: index, end: index + 1, name: seen[token.phase] > 1 ? `${token.phase}-${seen[token.phase]}` : token.phase });
    }
  });
  return segments.filter((segment) => segment.phase !== "end");
}

export const contentText = (message) =>
  typeof message.content === "string" ? message.content : (message.content ?? []).map((part) => part.text ?? `[${part.type}]`).join("");

/** The messages a request adds to the one it extends, as `{index, message}`, without the parent's own reply. */
export function newMessages(request) {
  const known = request.parent?.body.messages.length ?? 0;
  const added = request.body.messages.map((message, index) => ({ index, message })).slice(known);
  return request.parent && added[0]?.message.role === "assistant" ? added.slice(1) : added;
}

/** The name of the tool a tool message answers, from the call it names. */
export function toolOf(request, message) {
  const calls = request.body.messages.flatMap((other) => other.tool_calls ?? []);
  return calls.find((call) => call.id === message.tool_call_id)?.function?.name ?? null;
}

/**
 * The request whose replay holds what `request` read: itself, or, when only the last request of a conversation was
 * replayed, the earliest later one that extends it.
 */
export function replayOf(run, request) {
  const has = (other) => existsSync(join(other.folder, "prompt.jsonl"));
  if (has(request)) return request;
  const extendsIt = (other) => { for (let up = other.parent; up; up = up.parent) if (up === request) return true; return false; };
  return run.requests.find((other) => has(other) && extendsIt(other)) ?? null;
}

/** Python's `str.isspace` at both ends: what the chat template trims from a message. */
const trimmed = (text) => text.replace(/^[\s\x1c-\x1f\x85]+|[\s\x1c-\x1f\x85]+$/g, "");

/** The text the Qwen3.5 template puts around a message's content, which finds it in the prompt without doubt. */
const AROUND = { tool: ["<tool_response>\n", "\n</tool_response>"], user: ["user\n", ""], system: ["", ""], developer: ["", ""] };

/**
 * Where the content of each message stands in the tokens of a prompt: a map from message index to `{from, to}` bytes of
 * `joined`. A message that is not found, or is empty, is absent.
 */
export function locateMessages(messages, joined) {
  const found = new Map();
  let cursor = 0;
  messages.forEach((message, index) => {
    const around = AROUND[message.role];
    const content = trimmed(contentText(message));
    if (!around || !content) return;
    const at = joined.bytes.indexOf(around[0] + content + around[1], cursor);
    if (at < 0) return;
    const from = at + Buffer.byteLength(around[0]);
    const to = from + Buffer.byteLength(content);
    found.set(index, { from, to });
    cursor = to;
  });
  return found;
}

/** What a reply said, from its raw response, for a reply that left no token records. Reads only the visible fields. */
export function replyFromResponse(request) {
  const phases = { thinking: "", text: "", tool_call: "" };
  for (const message of piecesOf(request)) {
    phases.thinking += message?.reasoning_content ?? "";
    phases.text += message?.content ?? "";
    for (const call of message?.tool_calls ?? []) phases.tool_call += `${call.function?.name ? `\n${call.function.name} ` : ""}${call.function?.arguments ?? ""}`;
  }
  return Object.entries(phases).filter(([, text]) => text).map(([phase, text]) => ({ phase, text }));
}

/**
 * The calls of a recorded reply, each as `{name, arguments}` with the arguments as the text the reply gave. A stream
 * gives a call in pieces that name its place; where they name none, a piece with a name begins a call.
 */
export function callsFromResponse(request) {
  const calls = [];
  for (const message of piecesOf(request)) {
    for (const call of message?.tool_calls ?? []) {
      const at = call.index ?? (call.function?.name ? calls.length : calls.length - 1);
      const one = (calls[at] ??= { name: "", arguments: "" });
      one.name += call.function?.name ?? "";
      one.arguments += call.function?.arguments ?? "";
    }
  }
  return calls.filter(Boolean);
}

/** The pieces of a recorded reply in order: the deltas of a stream, or the one message of a whole reply. */
function piecesOf(request) {
  const stream = join(request.folder, "response.sse");
  const whole = join(request.folder, "response.json");
  const pieces = [];
  if (existsSync(stream)) {
    for (const line of readFileSync(stream, "utf8").split("\n")) {
      if (!line.startsWith("data:")) continue;
      try {
        pieces.push(JSON.parse(line.slice(5)).choices?.[0]?.delta);
      } catch {
        // `[DONE]`, or a line cut by an abort.
      }
    }
  } else if (existsSync(whole)) {
    try {
      pieces.push(readJson(whole).choices?.[0]?.message);
    } catch {
      // An error page or a cut body has no reply.
    }
  }
  return pieces;
}

/** Runs a script's main function when the file is the one started, and prints its error as one line. */
export async function runScript(url, usage, count, main) {
  if (process.argv[1] !== (await import("node:url")).fileURLToPath(url)) return;
  const args = process.argv.slice(2);
  try {
    if (args.length < count) throw new Error(`Usage: node ${basename(process.argv[1])} ${usage}`);
    await main(...args);
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}

/** Splits a command line into its places and its `--name value` parameters, which replace the defaults. */
export function parametersOf(args, defaults) {
  const parameters = { ...defaults };
  const places = [];
  for (let index = 0; index < args.length; index++) {
    const name = args[index].startsWith("--") ? args[index].slice(2) : null;
    if (name === null) places.push(args[index]);
    else if (!Object.hasOwn(defaults, name)) throw new Error(`Unknown parameter --${name}; there are: ${Object.keys(defaults).join(", ")}`);
    else {
      const text = args[++index];
      const value = typeof defaults[name] === "number" ? Number(text) : Array.isArray(defaults[name]) ? String(text).split(",").map(Number) : text;
      if (value === undefined || [value].flat().some(Number.isNaN)) throw new Error(`--${name} needs a value like ${defaults[name]}`);
      parameters[name] = value;
    }
  }
  return { places, parameters };
}
