// What the model's doubt looks like over a whole program: the figures of the first whole write of the task's file in each
// run, over all its tokens, over its lines of code, over its free text and by class of token, the tokens it was least sure
// of, and the same over the runs that pass and those that fail. Beside them, failed against passed runs by the scores of L6.

import { CLASSES, firstWriteOf, shown } from "./code-lines.mjs";
import { batchesOf, batchesRead, classedOf } from "./line-marks.mjs";
import { optionsOf } from "./options.mjs";
import { parametersOf, runScript } from "./records.mjs";
import { checkGenerated } from "./soundness.mjs";
import { mean, median, quantile } from "./stats.mjs";
import { WHOLE_RUNS, judgeSides, scoreOf } from "./whole-runs.mjs";

const { permutations, ...ofWholeRuns } = WHOLE_RUNS;
/** `largest` tokens are shown of each run; failed and passed runs are compared from `least_runs` in all and `least_side` of each on. */
export const PROFILE = { ...ofWholeRuns, largest: 5, least_runs: 20, least_side: 5 };

const SIGNALS = ["entropy", "surprisal"];
/** The classes of the looks at lines, the strings, and `other`: white space and paths outside a string. */
export const ALL_CLASSES = [...CLASSES, "string", "other"];
const SUMMED = ["tokens", "lines", "code_lines", ...SIGNALS, "off_favourite", "code", "by_class", "code_by_class", "prose"];

/** The figures of some tokens. Without tokens every figure but their number is null. */
function figuresOf(tokens, parameters) {
  const of = (values) => ({ mean: mean(values), median: median(values), upper_tenth: quantile(values, parameters.quantile), largest: quantile(values, 1) });
  return {
    tokens: tokens.length, ...Object.fromEntries(SIGNALS.map((signal) => [signal, of(tokens.map((token) => token[signal]))])),
    off_favourite: tokens.length ? tokens.filter(({ rank }) => rank > 1).length / tokens.length : null,
  };
}

/** The profile of a run by its first whole write, with the tokens it was made of; only `writes`, which is 0, without one. */
function profileOf(run, parameters) {
  const write = firstWriteOf(run);
  if (!write) return { figures: { writes: 0 }, tokens: [] };
  const { writes, request, lines } = write;
  const tokens = write.tokens.map((token) => {
    const code = token.scored && lines[token.line].code;
    return { ...shown(token), class: token.class ?? "other", line: token.line, code, prose: token.free && !code };
  });
  const inCode = tokens.filter(({ code }) => code);
  const mostOf = (some) => some.toSorted((a, b) => b.entropy - a.entropy).slice(0, parameters.largest);
  const byClass = (some) => Object.fromEntries(ALL_CLASSES.map((name) => [name, figuresOf(some.filter((token) => token.class === name), parameters)]));
  const listed = (some) => some.map(({ text, class: name, line, entropy, surprisal, rank, favourite }) => ({ text, class: name, line: line + 1, line_text: lines[line].text, entropy, surprisal, rank, favourite }));
  const [most, mostInCode] = [mostOf(tokens), mostOf(inCode)];
  return {
    tokens, most, inCode, mostInCode,
    figures: {
      writes, request, lines: lines.length, code_lines: lines.filter(({ code }) => code).length, impossible_values: write.tokens.filter((token) => checkGenerated(token).length).length,
      ...figuresOf(tokens, parameters),
      // As the looks at lines score them: without white space and without the comment at the end of a line.
      code: figuresOf(inCode, parameters),
      by_class: byClass(tokens),
      code_by_class: byClass(inCode),
      // The words of comments and docstrings; a token is never in both this and `code`.
      prose: figuresOf(tokens.filter(({ prose }) => prose), parameters),
      largest: listed(most), largest_in_code: listed(mostInCode),
    },
  };
}

/** The median, the smallest and the largest of each figure over the runs that have it, in the shape of the figures. */
function spreadOf(figures) {
  const [first] = figures;
  if (first !== null && typeof first === "object") return Object.fromEntries(Object.keys(first).map((key) => [key, spreadOf(figures.map((one) => one[key]))]));
  const values = figures.filter((value) => value !== null);
  return { median: median(values), smallest: quantile(values, 0), largest: quantile(values, 1) };
}

/** The tokens of all runs by class, and how many of each run's least sure ones, `most`, are of it. */
function pooledOf(tokens, most) {
  const classes = Map.groupBy(tokens, (token) => token.class);
  return Object.fromEntries(ALL_CLASSES.map((name) => [name, {
    tokens: classes.get(name)?.length ?? 0, mean_entropy: mean((classes.get(name) ?? []).map(({ entropy }) => entropy)),
    share_of_the_largest: mean(most.map((token) => Number(token.class === name))),
  }]));
}

function summaryOf(profiles) {
  if (!profiles.length) return { runs: 0 };
  return {
    runs: profiles.length, ...spreadOf(profiles.map(({ figures }) => Object.fromEntries(SUMMED.map((name) => [name, figures[name]])))),
    pooled_by_class: pooledOf(profiles.flatMap(({ tokens }) => tokens), profiles.flatMap(({ most }) => most)),
    pooled_code_by_class: pooledOf(profiles.flatMap(({ inCode }) => inCode), profiles.flatMap(({ mostInCode }) => mostInCode)),
  };
}

/** Failed against passed runs by the scores that L6 gives them, which are of the last whole write of a run. */
function wholeOf(classed, parameters) {
  const scores = classed.map(({ run, name }) => ({ run: run.name, name, ...scoreOf(run, name, "L6", parameters) }));
  const [failed, passed] = ["failed", "passed"].map((side) => scores.filter((score) => score.name === side && !score.left_out));
  const leftOut = Object.fromEntries(Map.groupBy(scores.filter((score) => score.left_out), (score) => score.left_out).entries().map(([reason, { length }]) => [reason, length]));
  const counts = { failed: failed.length, passed: passed.length, left_out: leftOut };
  const { least_runs: least, least_side: side } = parameters;
  if (failed.length + passed.length < least || Math.min(failed.length, passed.length) < side) return { ...counts, area: null, reason: `fewer than ${least} runs, or than ${side} on a side` };
  const { signals } = judgeSides("L6", failed, passed, { ...parameters, permutations: 0 });
  return { ...counts, area: Object.fromEntries(SIGNALS.map((signal) => [signal, { area: signals[signal].auc, interval: signals[signal].interval }])) };
}

/** The profiles of the runs of `batches`, as `{runs, ..., summary, whole}`. */
export function profile(batches, parameters = PROFILE) {
  const classed = classedOf(batches);
  const profiles = classed.map(({ batch, run, name }) => ({ batch, run: run.name, class: name, ...profileOf(run, parameters) }));
  const written = profiles.filter(({ figures }) => figures.writes);
  // A value that cannot be enters no figure over runs, as it enters no look.
  const sound = written.filter(({ figures }) => !figures.impossible_values);
  const of = (name) => summaryOf(sound.filter((one) => one.class === name));
  return {
    runs_with_a_write: written.length, runs_with_several_writes: written.filter(({ figures }) => figures.writes > 1).length, runs_with_impossible_values: written.length - sound.length,
    runs: profiles.map(({ batch, run, class: name, figures }) => ({ batch, run, class: name, ...figures })),
    summary: { all: summaryOf(sound), passed: of("passed"), failed: of("failed"), undecided: of("undecided") },
    whole: wholeOf(classed, parameters),
  };
}

await runScript(import.meta.url, "[--task <code>] [--leave-out <file>] [--until <run number>] <batch> <outcomes.jsonl> [<batch> <outcomes.jsonl> ...] [--parameter value ...]", 2, (...args) => {
  const { rest, options } = optionsOf(args, ["task", "leave-out", "until"]);
  const { places, parameters } = parametersOf(rest, PROFILE);
  const { task, batches, about } = batchesOf(places, options);
  console.log(JSON.stringify({ task: task.code, ...about, batches: batchesRead(batches), parameters, ...profile(batches, parameters) }, null, 2));
});
