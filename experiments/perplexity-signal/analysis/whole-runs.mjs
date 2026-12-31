// The sixth look, fixed before any value of the second batch was read: does the model's uncertainty while it writes the
// game tell the runs whose game fails the checklist from those whose game passes it? A run is one event or one control,
// and a script decided its outcome, so there is no annotator and nothing to match.

import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { LOOKS, TOO_FEW, VERDICT, drawAgain, groupsOf, verdictOfLook } from "./looks.mjs";
import { generatedOf, generatedWithTop, openBatch, parametersOf, readLines, replyFromResponse, runScript, writeJson, writeLines } from "./records.mjs";
import { SIGNALS, annotate, summary } from "./signals.mjs";
import { checkGenerated } from "./soundness.mjs";
import { matchedAuc, percentileInterval, permutationP, random, sampleWithout } from "./stats.mjs";

/** The parameters of this look, each with the default the other looks have. */
export const WHOLE_RUNS = { quantile: LOOKS.quantile, seed: LOOKS.seed, bootstrap: LOOKS.bootstrap, permutations: LOOKS.permutations };

const FILE = "pong.html";
const NAMES = ["surprisal", "entropy"];
const ANSWERS = ["yes", "no", "unknown"];

/** The class of an outcome line: `failed`, `passed`, `undecided`, `no_file`, or `no_outcome` when there is no line. */
export function classOf(outcome) {
  if (!outcome) return "no_outcome";
  const items = Object.values(outcome).filter((value) => ANSWERS.includes(value));
  if (outcome.file === false || !items.length) return "no_file";
  if (items.includes("no")) return "failed";
  return items.every((value) => value === "yes") ? "passed" : "undecided";
}

/** The lines of an outcomes file by the name of their run. Refuses a line that names no run of the batch, or one named before. */
export function readOutcomes(file, runs) {
  const outcomes = new Map();
  for (const line of readLines(file)) {
    const name = typeof line.run === "number" ? `run-${line.run}` : line.run;
    if (!runs.some((run) => run.name === name)) throw new Error(`${file} has a line for ${name}, which is no run of its batch`);
    if (outcomes.has(name)) throw new Error(`${file} has two lines for ${name}`);
    outcomes.set(name, line);
  }
  return outcomes;
}

/**
 * Whether a request's reply holds a whole call that writes the game: one that gives a path ending in the file's name
 * and the file's `content`. So a call that reads, edits or presents the file is none, and nor is one that was cut.
 */
export function writesTheGame(request) {
  // One line per call, its name and then its arguments: JSON text has no line break of its own.
  const calls = replyFromResponse(request).find(({ phase }) => phase === "tool_call")?.text.split("\n") ?? [];
  return calls.some((call) => {
    try {
      const { file_path: filePath, path = filePath, content } = JSON.parse(call.slice(call.indexOf(" ") + 1));
      return typeof path === "string" && path.endsWith(FILE) && typeof content === "string";
    } catch {
      return false;
    }
  });
}

/**
 * The scores of a run's last reply that wrote the game: `{request, tokens, signals, impossible}`, all null when there is
 * none or it left no records. `impossible` counts the scored tokens with a value that cannot be, by the soundness check.
 */
export function scoreOf(run, parameters) {
  const request = run.requests.findLast(writesTheGame);
  const rows = request ? annotate(generatedOf(request), SIGNALS).filter((row) => row.phase === "tool_call") : [];
  if (!rows.length) return { request: null, tokens: null, signals: null, impossible: null };
  const figures = summary(rows, { ...SIGNALS, quantile: parameters.quantile });
  const impossible = generatedWithTop(request).filter((token) => token.phase === "tool_call" && checkGenerated(token).length).length;
  return { request: request.n, tokens: figures.tokens, signals: Object.fromEntries(NAMES.map((name) => [name, figures[`${name}_quantile`]])), impossible };
}

/** Every run of the batches `{batch, runs, outcomes}` with the class of its outcome and its scores. Refuses a run name that occurs twice. */
export function scoreRuns(batches, parameters) {
  const seen = new Map();
  return batches.flatMap(({ batch, runs, outcomes }) => runs.map((run) => {
    if (seen.has(run.name)) throw new Error(`${run.name} is in two batches, ${seen.get(run.name)} and ${batch}: run names must be unique`);
    seen.set(run.name, batch);
    return { batch, run: run.name, class: classOf(outcomes.get(run.name)), ...scoreOf(run, parameters) };
  }));
}

/** The area for telling failed from passed runs by a score; all the runs are one item, so it is the plain area. Null when a side is empty. */
const areaOf = (failed, passed, score) => matchedAuc([{ events: failed.map(score), controls: passed.map(score) }]);

/** The sixth look on the lines of `scoreRuns`, in the shape of a look of `looks.json`, with the baseline beside its signals. */
export function judgeRuns(scores, parameters = WHOLE_RUNS) {
  const leftOut = { undecided: 0, no_file: 0, no_outcome: 0, no_call: 0, impossible_values: 0 };
  const entered = scores.filter((run) => {
    const reason = !["failed", "passed"].includes(run.class) ? run.class : !run.signals ? "no_call" : run.impossible ? "impossible_values" : null;
    if (reason) leftOut[reason]++;
    return !reason;
  });
  const failed = entered.filter((run) => run.class === "failed");
  const passed = entered.filter((run) => run.class === "passed");
  const base = { look: "L6", title: "Runs whose game fails the checklist", events: failed.length, controls: passed.length };
  const rest = { left_out: leftOut, thresholds: VERDICT, parameters };
  if (!failed.length || !passed.length) return { ...base, verdict: TOO_FEW, signals: {}, baseline: null, ...rest };

  const seeded = (purpose) => random(`${parameters.seed}:L6:${purpose}`);
  const signalOf = (name) => (run) => run.signals[name];
  const lengthOf = (run) => run.tokens;
  // The failed runs share the passed ones as controls, so an interval needs both drawn again.
  const stream = seeded("bootstrap");
  const again = Array.from({ length: parameters.bootstrap }, () => [drawAgain(failed, stream), drawAgain(passed, stream)]);
  const figuresOf = (score) => ({ auc: areaOf(failed, passed, score), interval: percentileInterval(again.map((drawn) => areaOf(...drawn, score)), VERDICT.interval) });
  // The outcomes move among the runs. The two signals share the p: each is compared with the better one of every shuffle.
  const next = seeded("permutation");
  const best = Array.from({ length: parameters.permutations }, () => {
    const order = [...sampleWithout(entered.length, next)].map((index) => entered[index]);
    return Math.max(...NAMES.map((name) => areaOf(order.slice(0, failed.length), order.slice(failed.length), signalOf(name))));
  });
  const groups = Object.entries(groupsOf(entered.map((run) => run.run)));
  const signals = Object.fromEntries(NAMES.map((name) => {
    const { auc, interval } = figuresOf(signalOf(name));
    const within = (members) => areaOf(failed.filter((run) => members.includes(run.run)), passed.filter((run) => members.includes(run.run)), signalOf(name));
    return [name, {
      auc, opposite_direction: auc <= 1 - VERDICT.auc, interval, p: permutationP(auc, best),
      by_group: Object.fromEntries(groups.map(([group, members]) => [group, within(members)])),
    }];
  }));
  const length = figuresOf(lengthOf);
  const larger = Math.max(...NAMES.map((name) => signals[name].auc));
  return {
    ...base, verdict: verdictOfLook(failed.length, signals), signals,
    // Beside the signals, never among them: it takes no part in the verdict.
    baseline: { name: "tokens", ...length, at_least_as_large_as_the_signals: length.auc >= larger - 1e-12 },
    ...rest,
  };
}

const figure = ({ auc, interval }) => `${auc.toFixed(3)} [${interval.map((value) => value.toFixed(3)).join(", ")}]`;

await runScript(import.meta.url, "<output folder> <batch> <outcomes.jsonl> [<batch> <outcomes.jsonl> ...] [--parameter value ...]", 3, (...args) => {
  const { places: [folder, ...pairs], parameters } = parametersOf(args, WHOLE_RUNS);
  if (!pairs.length || pairs.length % 2) throw new Error("Give each batch with its outcomes file after it");
  const batches = Array.from({ length: pairs.length / 2 }, (_, index) => {
    const [path, file] = pairs.slice(index * 2, index * 2 + 2);
    const runs = openBatch(path);
    // The digest fixes the outcomes that were read, as the freeze does for the markings of the other looks.
    return { batch: basename(resolve(path)), file: basename(file), sha256: createHash("sha256").update(readFileSync(file)).digest("hex"), runs, outcomes: readOutcomes(file, runs) };
  });
  const scores = scoreRuns(batches, parameters);
  const look = judgeRuns(scores, parameters);
  // Names and not whole paths, which would tell the user of the computer.
  writeJson(join(folder, "whole-runs.json"), { ...look, batches: batches.map(({ batch, file, sha256, runs }) => ({ batch, outcomes: file, sha256, runs: runs.length })) });
  writeLines(join(folder, "whole-runs.scores.jsonl"), scores);
  const { signals, baseline } = look;
  console.log(`L6 ${look.verdict} (${look.events} failed runs, ${look.controls} passed): ${Object.entries(signals).map(([name, signal]) => `${name} ${figure(signal)} p=${signal.p.toFixed(4)}`).join("; ")}`);
  if (baseline) console.log(`Baseline, the number of tokens: ${figure(baseline)}, ${baseline.at_least_as_large_as_the_signals ? "at least as large as" : "smaller than"} the signals`);
  console.log(`Left out: ${Object.entries(look.left_out).map(([reason, count]) => `${reason} ${count}`).join(", ")}`);
});
