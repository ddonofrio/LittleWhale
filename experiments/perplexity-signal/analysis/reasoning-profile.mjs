// What the reasoning of the request that writes the file looks like: the figures of its thinking and, apart, of its call,
// for the first whole write of the task's file in each run, with how often the model repeats itself and how much it had
// reasoned before. Then failed against passed runs by each figure. An exploration, which has no word of its own.

import { firstWriteOf } from "./code-lines.mjs";
import { batchesOf, batchesRead, classedOf } from "./line-marks.mjs";
import { optionsOf } from "./options.mjs";
import { generatedOf, generatedWithTop, parametersOf, runScript } from "./records.mjs";
import { checkGenerated } from "./soundness.mjs";
import { mean, median, quantile } from "./stats.mjs";
import { WHOLE_RUNS, judgeSides } from "./whole-runs.mjs";

/** Failed and passed runs are compared from `least_runs` in all and `least_side` of each on; a repetition has a period of up to `longest_period` tokens. */
export const REASONING = { ...WHOLE_RUNS, longest_period: 64, least_runs: 20, least_side: 5 };

const PARTS = ["thinking", "tool_call"];

/** The largest number of consecutive tokens that are each the same bytes as the token some fixed period before. */
export function longestRepeat(tokens, longestPeriod = REASONING.longest_period) {
  const names = new Map();
  const ids = tokens.map(({ bytes }) => {
    const text = bytes.join();
    if (!names.has(text)) names.set(text, names.size);
    return names.get(text);
  });
  let longest = 0;
  for (let period = 1; period <= longestPeriod; period++) {
    let own = 0;
    for (let at = period; at < ids.length; at++) {
      own = ids[at] === ids[at - period] ? own + 1 : 0;
      if (own > longest) longest = own;
    }
  }
  return longest;
}

/** The figures of some tokens; without any, every figure but their number is null. */
function figuresOf(tokens, parameters) {
  const of = (values) => ({ mean: mean(values), upper_tenth: quantile(values, parameters.quantile), largest: quantile(values, 1) });
  const share = (holds) => (tokens.length ? tokens.filter(holds).length / tokens.length : null);
  const perHundred = (limit) => (tokens.length ? 100 * share(({ entropy }) => entropy > limit) : null);
  return {
    tokens: tokens.length, entropy: of(tokens.map(({ entropy }) => entropy)), surprisal: of(tokens.map(({ logprob }) => -logprob || 0)),
    off_favourite: share(({ rank }) => rank > 1), entropy_above_1: perHundred(1), entropy_above_2: perHundred(2),
    longest_repeat: tokens.length ? longestRepeat(tokens, parameters.longest_period) : null,
  };
}

/** The profile of a run by the request of its first whole write; only `request`, which is null, without one. */
function profileOf(run, parameters) {
  const write = firstWriteOf(run);
  if (!write) return { request: null };
  const at = run.requests.findIndex(({ n }) => n === write.request);
  const tokens = generatedWithTop(run.requests[at]).filter(({ phase }) => PARTS.includes(phase));
  return {
    request: write.request, agent: run.requests[at].agent ?? null, requests_before: at,
    earlier_reasoning_tokens: run.requests.slice(0, at).reduce((sum, request) => sum + generatedOf(request).filter(({ phase }) => phase === "thinking").length, 0),
    impossible_values: tokens.filter((token) => checkGenerated(token).length).length,
    ...Object.fromEntries(PARTS.map((part) => [part, figuresOf(tokens.filter(({ phase }) => phase === part), parameters)])),
  };
}

/** The figures of a profile that runs are compared by, each by its path, such as `thinking.entropy.mean`. */
function namedOf({ requests_before, earlier_reasoning_tokens, ...profile }) {
  const flat = (value, path) => (value !== null && typeof value === "object" ? Object.entries(value).flatMap(([key, one]) => flat(one, `${path}.${key}`)) : [[path, value]]);
  return Object.fromEntries([["requests_before", requests_before], ["earlier_reasoning_tokens", earlier_reasoning_tokens], ...PARTS.flatMap((part) => flat(profile[part], part))]);
}

/** Failed against passed runs by one figure, over the runs that have it, as L6 compares them; the p is of this figure alone. */
function comparisonOf(name, runs, parameters) {
  const [failed, passed] = ["failed", "passed"].map((side) => runs.filter((run) => run.class === side && run.named[name] !== null).map(({ run, named }) => ({ run, tokens: named[name], signals: { [name]: named[name] } })));
  const counts = { failed: failed.length, passed: passed.length, median_failed: median(failed.map(({ tokens }) => tokens)), median_passed: median(passed.map(({ tokens }) => tokens)) };
  const { least_runs: least, least_side: side } = parameters;
  if (failed.length + passed.length < least || Math.min(failed.length, passed.length) < side) return { ...counts, area: null, interval: null, p: null, reason: `fewer than ${least} runs, or than ${side} on a side` };
  const { auc, interval, p, opposite_direction } = judgeSides(`reasoning:${name}`, failed, passed, parameters, [name]).signals[name];
  return { ...counts, area: auc, interval, p, opposite_direction };
}

/** The profiles of the runs of `batches`, and failed against passed runs by each figure. */
export function reasoningProfile(batches, parameters = REASONING) {
  const runs = classedOf(batches).map(({ batch, run, name }) => ({ batch, run: run.name, class: name, ...profileOf(run, parameters) }));
  const written = runs.filter(({ request }) => request !== null);
  // A value that cannot be enters no comparison, as it enters no look.
  const sound = written.filter(({ impossible_values: impossible }) => !impossible).map((run) => ({ run: run.run, class: run.class, named: namedOf(run) }));
  return {
    runs_with_a_write: written.length, runs_with_impossible_values: written.length - sound.length, runs,
    comparisons: Object.fromEntries(Object.keys(sound[0]?.named ?? {}).map((name) => [name, comparisonOf(name, sound, parameters)])),
  };
}

const short = (value) => (value === null ? "-" : Number(value.toPrecision(4)).toString());

await runScript(import.meta.url, "[--task <code>] [--leave-out <file>] [--until <run number>] <batch> <outcomes.jsonl> [<batch> <outcomes.jsonl> ...] [--parameter value ...]", 2, (...args) => {
  const { rest, options } = optionsOf(args, ["task", "leave-out", "until"]);
  const { places, parameters } = parametersOf(rest, REASONING);
  const { task, batches, about } = batchesOf(places, options);
  const result = reasoningProfile(batches, parameters);
  console.log(JSON.stringify({ task: task.code, ...about, batches: batchesRead(batches), parameters, ...result }, null, 2));
  // Beside the object, so that the output stays one that a program can read.
  console.error(`${result.runs_with_a_write} of ${result.runs.length} runs wrote the file whole, ${result.runs_with_impossible_values} with impossible values`);
  for (const [name, { failed, passed, median_failed: ofFailed, median_passed: ofPassed, area, interval, p, reason }] of Object.entries(result.comparisons)) {
    console.error(`${name}: median ${short(ofFailed)} in ${failed} failed, ${short(ofPassed)} in ${passed} passed; ${area === null ? reason : `area ${area.toFixed(3)} [${interval.map((value) => value.toFixed(3)).join(", ")}] p=${p.toFixed(4)}`}`);
  }
});
