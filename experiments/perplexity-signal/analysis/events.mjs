// The markings: the events an annotator marks, their check, the match of two annotators, and the freeze. No value is
// read here.

import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { generatedOf, promptOf, readJson, readLines, writeJson } from "./records.mjs";

/** The types of analysis-procedure.md, step 1. */
export const TYPES = {
  bad_call: "A tool call with a wrong name or arguments, or one the tool refused or failed",
  false_belief: "A statement about the environment that the record contradicts: a file, function or result that is not there, a tool result misread",
  loop: "The same action or nearly the same text repeated without progress",
  drift: "Work on something that was not asked, or a subagent given a task that does not serve the goal",
  false_finish: "\"Done\" or \"works\" said while the checklist fails",
  defect: "The lines of the written code that cause a checklist failure",
  recovery: "The agent notices its own error and corrects it (a positive event)",
};

const FIELDS = ["run", "request", "agent", "side", "start", "end", "first_wrong", "type", "reason", "annotator"];

/**
 * What is wrong with a run's events, one line per fault. A span is `[start, end)`: `i` of generated.jsonl on the side
 * `generated`, `position` of prompt.jsonl on the side `read`. `first_wrong` is a token of the span, or null.
 */
export function faultsOf(run, events) {
  const faults = [];
  const limits = new Map();
  const limitsOf = (request, side) => {
    const key = `${request.n}:${side}`;
    if (!limits.has(key)) {
      const tokens = side === "generated" ? generatedOf(request) : promptOf(request);
      limits.set(key, side === "generated" ? [0, tokens.length] : [tokens[0]?.position ?? 0, (tokens.at(-1)?.position ?? -1) + 1]);
    }
    return limits.get(key);
  };
  events.forEach((event, index) => {
    const fault = (text) => faults.push(`${run.name}, event ${index + 1}: ${text}`);
    for (const field of FIELDS) if (!(field in event)) fault(`no ${field}`);
    for (const field of Object.keys(event)) if (!FIELDS.includes(field)) fault(`unknown field ${field}`);
    if (event.run !== run.name) fault(`run is ${event.run}`);
    if (!Object.hasOwn(TYPES, event.type)) fault(`unknown type ${event.type}`);
    if (!event.reason || !event.annotator) fault("the reason or the annotator is empty");
    if (!["generated", "read"].includes(event.side)) return fault(`unknown side ${event.side}`);
    const request = run.byNumber.get(event.request);
    if (!request) return fault(`no request ${event.request}`);
    if (request.agent !== event.agent) fault(`request ${event.request} is of agent ${request.agent}, not ${event.agent}`);
    const { start, end, first_wrong: wrong } = event;
    const [low, high] = limitsOf(request, event.side);
    if (!Number.isInteger(start) || !Number.isInteger(end) || start < low || end > high || start >= end) return fault(`span ${start}-${end} is not within ${low}-${high}`);
    if (wrong !== null && !(Number.isInteger(wrong) && wrong >= start && wrong < end)) fault(`first_wrong ${wrong} is outside the span`);
  });
  return faults;
}

/**
 * Matches the events of two annotators, one to one: those of the same reply (or prompt) and side whose spans overlap,
 * equal types first, then the largest share of overlap. An agreed event keeps the tokens both marked, the types both
 * gave, and the earliest first wrong token either named; `anchor` is that token or the span's start. `outer` is
 * everything either marked. The rest are disputed.
 */
export function matchAnnotators(first, second) {
  const pairs = [];
  first.forEach((a, i) => second.forEach((b, j) => {
    if (a.run !== b.run || a.request !== b.request || a.side !== b.side) return;
    const shared = Math.min(a.end, b.end) - Math.max(a.start, b.start);
    if (shared <= 0) return;
    pairs.push({ i, j, same: a.type === b.type ? 1 : 0, share: shared / (Math.max(a.end, b.end) - Math.min(a.start, b.start)) });
  }));
  pairs.sort((a, b) => b.same - a.same || b.share - a.share || a.i - b.i || a.j - b.j);
  const usedFirst = new Set();
  const usedSecond = new Set();
  const agreed = [];
  for (const { i, j } of pairs) {
    if (usedFirst.has(i) || usedSecond.has(j)) continue;
    usedFirst.add(i);
    usedSecond.add(j);
    const [a, b] = [first[i], second[j]];
    const start = Math.max(a.start, b.start);
    const named = [a.first_wrong, b.first_wrong].filter((token) => token !== null);
    agreed.push({
      run: a.run, request: a.request, agent: a.agent, side: a.side, start, end: Math.min(a.end, b.end),
      anchor: named.length ? Math.min(...named) : start,
      types: [...new Set([a.type, b.type])], reasons: [a.reason, b.reason],
      outer: { start: Math.min(a.start, b.start), end: Math.max(a.end, b.end) },
    });
  }
  agreed.sort((a, b) => a.request - b.request || a.start - b.start);
  const disputed = [...first.filter((_, i) => !usedFirst.has(i)), ...second.filter((_, j) => !usedSecond.has(j))]
    .map((event) => ({ ...event, anchor: event.first_wrong ?? event.start, outer: { start: event.start, end: event.end } }));
  return { agreed, disputed };
}

const FREEZE = "freeze.json";
const EVENTS_FILE = /^(run-\d+)\.([\w-]+)\.events\.jsonl$/;
const digest = (file) => createHash("sha256").update(readFileSync(file)).digest("hex");
const markingFiles = (folder) => readdirSync(folder, { recursive: true, withFileTypes: true })
  .filter((entry) => entry.isFile()).map((entry) => join(entry.parentPath, entry.name).slice(join(folder, "/").length)).filter((name) => name !== FREEZE).sort();

/** The two annotators' events of every run, checked: `[{run, first, second}]`. */
function readMarkings(runs, folder) {
  const files = markingFiles(folder);
  const stray = files.filter((name) => EVENTS_FILE.test(name) && !runs.some((run) => run.name === EVENTS_FILE.exec(name)[1]));
  if (stray.length) throw new Error(`Events of a run that is not in the batch: ${stray.join(", ")}`);
  return runs.map((run) => {
    const own = files.filter((name) => EVENTS_FILE.exec(name)?.[1] === run.name);
    if (own.length !== 2) throw new Error(`${run.name} needs the events of two annotators (${run.name}.<annotator>.events.jsonl); found ${own.length}`);
    const [first, second] = own.map((name) => {
      const events = readLines(join(folder, name));
      const annotator = EVENTS_FILE.exec(name)[2];
      const faults = faultsOf(run, events);
      if (events.some((event) => event.annotator !== annotator)) faults.push(`${name}: an event is of another annotator`);
      if (faults.length) throw new Error(`${name} is not valid:\n${faults.join("\n")}`);
      return events;
    });
    return { run: run.name, first, second };
  });
}

/** Writes the digest of every file of a folder. A freeze is written once. */
export function writeFreeze(folder) {
  if (existsSync(join(folder, FREEZE))) throw new Error(`${folder} is already frozen`);
  const files = markingFiles(folder).map((name) => ({ file: name, sha256: digest(join(folder, name)) }));
  writeJson(join(folder, FREEZE), { frozen_at: new Date().toISOString(), files });
}

/**
 * The freeze of a folder, `{sha256, files}`; refuses when there is none, or when a file was changed, added or removed
 * since. The files that `passed` names are not read, and are not among `files`.
 */
export function checkFreeze(folder, script, passed = () => false) {
  const file = join(folder, FREEZE);
  if (!existsSync(file)) throw new Error(`${folder} is not frozen: run ${script} before any look`);
  const frozen = readJson(file).files.filter((entry) => !passed(entry.file));
  const now = markingFiles(folder).filter((name) => !passed(name));
  const changed = [
    ...frozen.filter(({ file: name, sha256 }) => !now.includes(name) || digest(join(folder, name)) !== sha256).map(({ file: name }) => name),
    ...now.filter((name) => !frozen.some((entry) => entry.file === name)),
  ];
  if (changed.length) throw new Error(`The markings changed after the freeze: ${changed.join(", ")}`);
  return { sha256: digest(file), files: frozen };
}

/** Checks the markings of two annotators and freezes them. */
export function freeze(runs, folder) {
  if (existsSync(join(folder, FREEZE))) throw new Error(`${folder} is already frozen`);
  readMarkings(runs, folder);
  writeFreeze(folder);
}

/** The frozen markings, matched; refuses as `checkFreeze` does. */
export function readFrozen(runs, folder) {
  const frozen = checkFreeze(folder, "freeze-events.mjs");
  const agreed = [];
  const disputed = [];
  for (const { first, second } of readMarkings(runs, folder)) {
    const matched = matchAnnotators(first, second);
    agreed.push(...matched.agreed);
    disputed.push(...matched.disputed);
  }
  return { agreed, disputed, freeze: frozen };
}
