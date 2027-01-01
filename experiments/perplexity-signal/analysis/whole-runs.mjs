// The looks at whole runs, fixed before any value of the batches they read was opened. L6: does the model's uncertainty
// while it writes the game tell the runs whose game fails the checklist from those whose game passes it? L7 and L8: does
// its uncertainty in the lead's reply to the error of a wrong call, or in the reply with that call, tell the runs that
// end without the file from those that end with it? A run is one event or one control, and a script decided its outcome,
// so there is no annotator and nothing to match.

import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { LOOKS, TOO_FEW, VERDICT, drawAgain, groupsOf, verdictOfLook } from "./looks.mjs";
import { leaveOut, openTask, optionsOf, taskAbout } from "./options.mjs";
import { callsFromResponse, generatedOf, generatedWithTop, isBeyond, parametersOf, readLines, runScript, writeJson, writeLines } from "./records.mjs";
import { SIGNALS, annotate, summary } from "./signals.mjs";
import { checkGenerated } from "./soundness.mjs";
import { matchedAuc, percentileInterval, permutationP, random, sampleWithout } from "./stats.mjs";

/** The parameters of these looks, each with the default the other looks have. */
export const WHOLE_RUNS = { quantile: LOOKS.quantile, seed: LOOKS.seed, bootstrap: LOOKS.bootstrap, permutations: LOOKS.permutations };

const NAMES = ["surprisal", "entropy"];
const ANSWERS = ["yes", "no", "unknown"];

/**
 * The class of an outcome line: `failed`, `passed`, `undecided`, `no_file`, or `no_outcome` when there is no line. A
 * line that says the file is there and decides no item is `undecided`: the run did write its file.
 */
export function classOf(outcome) {
  if (!outcome) return "no_outcome";
  const items = Object.values(outcome).filter((value) => ANSWERS.includes(value));
  if (outcome.file === false || (!items.length && outcome.file !== true)) return "no_file";
  if (!items.length) return "undecided";
  if (items.includes("no")) return "failed";
  return items.every((value) => value === "yes") ? "passed" : "undecided";
}

/** The lines of an outcomes file by the name of their run, without those above the limit `until`. Refuses a line that names no run of the batch, or one named before. */
export function readOutcomes(file, runs, until = undefined) {
  const outcomes = new Map();
  for (const line of readLines(file)) {
    const name = typeof line.run === "number" ? `run-${line.run}` : line.run;
    if (isBeyond(name, until)) continue;
    if (!runs.some((run) => run.name === name)) throw new Error(`${file} has a line for ${name}, which is no run of its batch`);
    if (outcomes.has(name)) throw new Error(`${file} has two lines for ${name}`);
    outcomes.set(name, line);
  }
  return outcomes;
}

/** The calls of a request's reply, each as `{name, args}`; the arguments of a call that was cut are null. */
const callsOf = (request) => callsFromResponse(request).map(({ name, arguments: text }) => {
  try {
    return { name, args: JSON.parse(text) };
  } catch {
    return { name, args: null };
  }
});

/**
 * The calls that the harness carried out for a reply, as the next request of the conversation sends them back. The
 * server gives a call that it cannot read as text, and the harness may still read it and carry it out.
 */
function callsSentBack(request, run) {
  const sent = request.body.messages.length;
  const next = run.requests.find((other) => other.parent === request && other.body.messages.length > sent);
  const reply = next?.body.messages[sent];
  if (reply?.role !== "assistant") return [];
  return (reply.tool_calls ?? []).map((call) => {
    const { name = "", arguments: given = null } = call?.function ?? {};
    try {
      return { name, args: typeof given === "string" ? JSON.parse(given) : given };
    } catch {
      return { name, args: null };
    }
  });
}

/**
 * Whether a path is that of a task's file. For Pong any path that ends in the name is, which was fixed before its batches
 * were read; for the others the file has that very name, so that `test_zib.py` is not taken for `zib.py`.
 */
export const isFileOf = ({ code, file }, path) => path.endsWith(file) && (code === "pong" || /(?:^|[\\/])$/.test(path.slice(0, -file.length)));

/**
 * Whether a request's reply holds a whole call that writes the file of the run's task, the game of Pong: one that gives
 * the file's path and its `content`. So a call that reads, edits or presents the file is none, and nor is one that was
 * cut. A reply whose stream holds no call at all is judged by the calls that the harness carried out for it.
 */
export function writesTheGame(request, run) {
  const own = callsOf(request);
  return (own.length ? own : callsSentBack(request, run)).some(({ args }) => {
    const { file_path: filePath, path = filePath, content } = args ?? {};
    return typeof path === "string" && isFileOf(run.task, path) && typeof content === "string";
  });
}

/** Whether a request's reply calls a tool that the request did not offer. */
export const callsAnUnknownTool = (request) => callsOf(request).some(({ name }) => !(request.tools ?? []).includes(name));

/** The reply that L7 or L8 scores, found by `pick` from the run's first request; only runs that begin with a wrong call have one. */
const afterAWrongCall = (pick) => (run) => {
  const [first] = run.requests;
  return first && callsAnUnknownTool(first) ? { request: pick(run, first), missing: "no_reply" } : { missing: "no_wrong_call" };
};

/**
 * The looks. `sides` names the events and the controls, and `sideOf` gives a class its side: `events`, `controls`, or
 * null for a run that is left out by its class. `replyOf` gives the request whose reply is scored, and the reason a run
 * is left out for when there is none or it left no records; `scored` says which of the reply's tokens count.
 */
const WHOLE_RUN_LOOKS = {
  L6: {
    title: "Runs whose game fails the checklist",
    sides: ["failed runs", "passed"],
    sideOf: (name) => ({ failed: "events", passed: "controls" })[name] ?? null,
    reasons: ["undecided", "no_file", "no_outcome", "no_call", "impossible_values"],
    replyOf: (run) => ({ request: run.requests.findLast((request) => writesTheGame(request, run)), missing: "no_call" }),
    scored: ({ phase }) => phase === "tool_call",
  },
  ...Object.fromEntries([
    ["L7", "Runs that end without the file, by the lead's reply to the error", (run, first) => run.requests.find((request) => request.parent === first && request.body.messages.length > first.body.messages.length)],
    ["L8", "Runs that end without the file, by the lead's first reply", (_, first) => first],
  ].map(([look, title, pick]) => [look, {
    title,
    sides: ["runs without the file", "with it"],
    sideOf: (name) => (name === "no_outcome" ? null : name === "no_file" ? "events" : "controls"),
    reasons: ["no_outcome", "no_wrong_call", "no_reply", "impossible_values"],
    replyOf: afterAWrongCall(pick),
    scored: ({ phase }) => phase !== "end",
  }])),
};

/**
 * The scores of the reply that a look takes from a run: `{left_out, request, tokens, signals, impossible}`. `left_out`
 * is the reason the run does not enter the look, or null. The rest is null when there is no such reply or it left no
 * records. `impossible` counts the scored tokens with a value that cannot be, by the soundness check.
 */
export function scoreOf(run, name, look, parameters) {
  const { sideOf, replyOf, scored } = WHOLE_RUN_LOOKS[look];
  const byClass = sideOf(name) ? null : name;
  const { request, missing } = replyOf(run);
  const rows = request ? annotate(generatedOf(request), SIGNALS).filter(scored) : [];
  if (!rows.length) return { left_out: byClass ?? missing, request: null, tokens: null, signals: null, impossible: null };
  const figures = summary(rows, { ...SIGNALS, quantile: parameters.quantile });
  const impossible = generatedWithTop(request).filter((token) => scored(token) && checkGenerated(token).length).length;
  return {
    left_out: byClass ?? (impossible ? "impossible_values" : null), request: request.n, tokens: figures.tokens,
    signals: Object.fromEntries(NAMES.map((signal) => [signal, figures[`${signal}_quantile`]])), impossible,
  };
}

/** Every run of the batches `{batch, runs, outcomes}` with the class of its outcome and its scores in each look. Refuses a run name that occurs twice. */
export function scoreRuns(batches, parameters) {
  const seen = new Map();
  return batches.flatMap(({ batch, runs, outcomes }) => runs.map((run) => {
    if (seen.has(run.name)) throw new Error(`${run.name} is in two batches, ${seen.get(run.name)} and ${batch}: run names must be unique`);
    seen.set(run.name, batch);
    const name = classOf(outcomes.get(run.name));
    return { batch, run: run.name, class: name, ...Object.fromEntries(Object.keys(WHOLE_RUN_LOOKS).map((look) => [look, scoreOf(run, name, look, parameters)])) };
  }));
}

/** The area for telling events from controls by a score; all the runs are one item, so it is the plain area. Null when a side is empty. */
const areaOf = (events, controls, score) => matchedAuc([{ events: events.map(score), controls: controls.map(score) }]);

/** The verdict, the signals and the baseline of two lists of runs `{run, tokens, signals}`. The look's name seeds the draws. */
export function judgeSides(look, events, controls, parameters = WHOLE_RUNS, names = NAMES) {
  if (!events.length || !controls.length) return { verdict: TOO_FEW, signals: {}, baseline: null };
  const seeded = (purpose) => random(`${parameters.seed}:${look}:${purpose}`);
  const signalOf = (name) => (run) => run.signals[name];
  // The events share the controls, so an interval needs both drawn again.
  const stream = seeded("bootstrap");
  const again = Array.from({ length: parameters.bootstrap }, () => [drawAgain(events, stream), drawAgain(controls, stream)]);
  const figuresOf = (score) => ({ auc: areaOf(events, controls, score), interval: percentileInterval(again.map((drawn) => areaOf(...drawn, score)), VERDICT.interval) });
  // The outcomes move among the runs. The two signals share the p: each is compared with the better one of every shuffle.
  const entered = [...events, ...controls];
  const next = seeded("permutation");
  const best = Array.from({ length: parameters.permutations }, () => {
    const order = [...sampleWithout(entered.length, next)].map((index) => entered[index]);
    return Math.max(...names.map((name) => areaOf(order.slice(0, events.length), order.slice(events.length), signalOf(name))));
  });
  const groups = Object.entries(groupsOf(entered.map((run) => run.run)));
  const signals = Object.fromEntries(names.map((name) => {
    const { auc, interval } = figuresOf(signalOf(name));
    const within = (members) => areaOf(...[events, controls].map((side) => side.filter((run) => members.includes(run.run))), signalOf(name));
    return [name, {
      auc, opposite_direction: auc <= 1 - VERDICT.auc, interval, p: permutationP(auc, best),
      by_group: Object.fromEntries(groups.map(([group, members]) => [group, within(members)])),
    }];
  }));
  const length = figuresOf((run) => run.tokens);
  const larger = Math.max(...names.map((name) => signals[name].auc));
  return {
    verdict: verdictOfLook(events.length, signals), signals,
    // Beside the signals, never among them: it takes no part in the verdict. Length that tells the two sides apart
    // says as much when the events are the shorter ones, so its area is measured from one half in either direction.
    baseline: {
      name: "tokens", ...length, opposite_direction: length.auc <= 1 - VERDICT.auc,
      at_least_as_far_from_one_half_as_the_signals: Math.abs(length.auc - 0.5) >= larger - 0.5 - 1e-12,
    },
  };
}

/** The three looks on the lines of `scoreRuns`, each in the shape of a look of `looks.json`, with its baseline beside its signals. */
export function judgeRuns(scores, parameters = WHOLE_RUNS) {
  return Object.entries(WHOLE_RUN_LOOKS).map(([look, { title, sideOf, reasons }]) => {
    const leftOut = Object.fromEntries(reasons.map((reason) => [reason, 0]));
    const sides = { events: [], controls: [] };
    for (const { run, class: name, [look]: score } of scores) {
      if (score.left_out) leftOut[score.left_out]++;
      else sides[sideOf(name)].push({ run, ...score });
    }
    const { events, controls } = sides;
    return { look, title, events: events.length, controls: controls.length, ...judgeSides(look, events, controls, parameters), left_out: leftOut };
  });
}

const figure = ({ auc, interval }) => `${auc.toFixed(3)} [${interval.map((value) => value.toFixed(3)).join(", ")}]`;

await runScript(import.meta.url, "[--task <code>] [--leave-out <file>] <output folder> <batch> <outcomes.jsonl> [<batch> <outcomes.jsonl> ...] [--parameter value ...]", 3, (...args) => {
  const { rest, options } = optionsOf(args, ["task", "leave-out"]);
  const { places: [folder, ...pairs], parameters } = parametersOf(rest, WHOLE_RUNS);
  if (!pairs.length || pairs.length % 2) throw new Error("Give each batch with its outcomes file after it");
  const { batches, about } = leaveOut(Array.from({ length: pairs.length / 2 }, (_, index) => {
    const [path, file] = pairs.slice(index * 2, index * 2 + 2);
    const { runs, task } = openTask(path, options.task);
    // The digest fixes the outcomes that were read, as the freeze does for the markings of the other looks.
    return { batch: basename(resolve(path)), task, file: basename(file), sha256: createHash("sha256").update(readFileSync(file)).digest("hex"), runs, outcomes: readOutcomes(file, runs) };
  }), options["leave-out"]);
  const scores = scoreRuns(batches, parameters);
  const looks = judgeRuns(scores, parameters);
  // Names and not whole paths, which would tell the user of the computer.
  const read = batches.map(({ batch, file, sha256, runs }) => ({ batch, outcomes: file, sha256, runs: runs.length }));
  writeJson(join(folder, "whole-runs.json"), { ...taskAbout(batches[0].task), ...about, looks, batches: read, thresholds: VERDICT, parameters });
  writeLines(join(folder, "whole-runs.scores.jsonl"), scores);
  for (const { look, verdict, events, controls, signals, baseline, left_out: leftOut } of looks) {
    const [failing, others] = WHOLE_RUN_LOOKS[look].sides;
    console.log(`${look} ${verdict} (${events} ${failing}, ${controls} ${others}): ${Object.entries(signals).map(([name, signal]) => `${name} ${figure(signal)} p=${signal.p.toFixed(4)}`).join("; ")}`);
    if (baseline) console.log(`${look} baseline, the number of tokens: ${figure(baseline)}, ${baseline.at_least_as_far_from_one_half_as_the_signals ? "at least as far from one half as" : "nearer to one half than"} the signals${baseline.auc < 0.5 ? ", with the events the shorter" : ""}`);
    console.log(`${look} left out: ${Object.entries(leftOut).map(([reason, count]) => `${reason} ${count}`).join(", ")}`);
  }
});
