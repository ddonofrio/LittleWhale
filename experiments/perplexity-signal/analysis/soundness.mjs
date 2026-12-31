// Step 0 of the procedure, items 2 to 4: the values are possible, the two sides agree, and the positive control holds.
// Item 1 is the recorder's own.

import { existsSync } from "node:fs";
import { join } from "node:path";
import { generatedOf, generatedWithTop, joinTokens, openBatch, parametersOf, promptOf, runScript, writeJson } from "./records.mjs";
import { matchedAuc, mean, median, quantile } from "./stats.mjs";

export const SOUNDNESS = {
  tolerance: 1e-3, // nats, for the rounding of stored values; also the share by which probabilities may pass one
  max_median_difference: 0.05, // nats, between a token generated and the same token read again, over ...
  informative_surprisal: 0.1, // ... the tokens at least this surprising when generated: the many near-certain ones agree with anything
  max_ids_differ_share: 0.5, // of the positions of a reply that a later request reads again
  min_control_auc: 0.8, // the chance that a free choice has more entropy than boilerplate
};

const finite = (token) => ["logprob", "rank", "entropy", "margin"].every((name) => Number.isFinite(token[name]));

export function checkRead(token, { tolerance } = SOUNDNESS) {
  if (!finite(token)) return ["not_a_number"];
  const faults = [];
  if (token.logprob > tolerance) faults.push("positive_logprob");
  if (token.entropy < -tolerance) faults.push("negative_entropy");
  if (token.margin < -tolerance) faults.push("negative_margin");
  if (!Number.isInteger(token.rank) || token.rank < 1) faults.push("impossible_rank");
  return faults;
}

export function checkGenerated(token, parameters = SOUNDNESS) {
  const faults = checkRead(token, parameters);
  if (faults.length) return faults;
  const { tolerance } = parameters;
  const top = token.top ?? [];
  if (!top.length) return ["no_top"];
  if (top.some((entry, index) => index && entry.logprob > top[index - 1].logprob + 1e-9)) faults.push("top_not_descending");
  const listed = top[token.rank - 1];
  const agrees = listed
    ? listed.id === token.id && Math.abs(listed.logprob - token.logprob) <= tolerance
    : !top.some((entry) => entry.id === token.id) && token.logprob <= top.at(-1).logprob + tolerance;
  if (!agrees) faults.push("rank_disagrees_with_top");
  if (top.length > 1 && Math.abs(top[0].logprob - top[1].logprob - token.margin) > tolerance) faults.push("margin_disagrees_with_top");
  const total = top.reduce((sum, entry) => sum + Math.exp(entry.logprob), listed ? 0 : Math.exp(token.logprob));
  if (total > 1 + tolerance) faults.push("probabilities_above_one");
  return faults;
}

function sanityOf(run, parameters) {
  const faults = {};
  const checked = { generated: 0, read: 0 };
  const missing = { generated: [], read: [] };
  const look = (side, request, tokens, check) => {
    checked[side] += tokens.length;
    if (!tokens.length) missing[side].push(request.n);
    tokens.forEach((token, index) => {
      const found = check(token, parameters);
      if (index && token.position !== tokens[index - 1].position + 1) found.push("positions_not_consecutive");
      for (const name of found) {
        const entry = (faults[`${side}:${name}`] ??= { count: 0, first: { request: request.n, position: token.position } });
        entry.count++;
      }
    });
  };
  for (const request of run.requests) {
    look("generated", request, generatedWithTop(request), checkGenerated);
    look("read", request, promptOf(request), checkRead);
  }
  return { passed: checked.generated > 0 && checked.read > 0 && !Object.keys(faults).length, checked, requests_without_records: missing, faults };
}

/** The earliest replayed request that reads the reply of `request` again: one that extends it with that reply in place. */
function rereadOf(run, request) {
  const known = request.body.messages.length;
  return run.requests.find((other) => {
    if (!existsSync(join(other.folder, "prompt.jsonl")) || other.body.messages[known]?.role !== "assistant") return false;
    let child = other;
    while (child && child.parent !== request) child = child.parent;
    // A child with no message more is a repetition of the request, whose own reply took the place of this one.
    return child && child.body.messages.length > known;
  });
}

const distribution = (values) => ({ tokens: values.length, ...Object.fromEntries([["q05", 0.05], ["q25", 0.25], ["median", 0.5], ["q75", 0.75], ["q95", 0.95]].map(([name, q]) => [name, quantile(values, q)])) });

/**
 * Each token of a reply with the token that reads it again, or with nothing. The two series begin at the same position.
 * From there they are matched by the bytes they cover: text that the model wrote as one token can be split otherwise when
 * it is read (`=file` against `=` and `file`), and then the positions part by one. A pair holds the same ID at the same
 * byte of the reply. Returns null from the token that no later prompt holds.
 */
export function pairsOf(generated, read) {
  const pairs = [];
  if (!generated.length) return pairs;
  let position = generated[0].position;
  let written = 0;
  let seen = 0;
  for (const token of generated) {
    // The read tokens that end before this one begins are passed.
    for (let before = read.get(position); before && seen + before.bytes.length <= written && !(seen === written && before.id === token.id); before = read.get(position)) {
      seen += before.bytes.length;
      position++;
    }
    const again = read.get(position);
    if (!again) break;
    const same = seen === written && again.id === token.id;
    pairs.push(same ? again : undefined);
    written += token.bytes.length;
    if (same) {
      seen += again.bytes.length;
      position++;
    }
  }
  return pairs;
}

/**
 * A token's log-probability when generated less that when read again, for the pairs of `pairsOf`. The verdict uses the
 * informative tokens before the first one without a pair, since after it the two were scored after other tokens. The
 * mean difference with the value one position before and after shows an off-by-one, which the IDs would not.
 */
function consistencyOf(run, parameters) {
  const replies = [];
  const shared = [];
  const informative = [];
  const same = [];
  const byShift = { "-1": [], 0: [], 1: [] };
  for (const request of run.requests) {
    const later = rereadOf(run, request);
    const generated = generatedOf(request);
    if (!later || !generated.length) continue;
    const read = new Map(promptOf(later).map((token) => [token.position, token]));
    const pairs = pairsOf(generated, read);
    let differ = 0;
    let firstDifferent = null;
    pairs.forEach((again, index) => {
      const token = generated[index];
      if (!again) {
        differ++;
        firstDifferent ??= token.i;
        return;
      }
      same.push(token.logprob - again.logprob);
      if (firstDifferent !== null) return;
      shared.push(token.logprob - again.logprob);
      if (-token.logprob >= parameters.informative_surprisal) informative.push(token.logprob - again.logprob);
      for (const shift of Object.keys(byShift)) {
        const beside = read.get(again.position + Number(shift));
        if (beside) byShift[shift].push(Math.abs(token.logprob - beside.logprob));
      }
    });
    const compared = pairs.length;
    replies.push({ request: request.n, read_again_in: later.n, positions: compared, ids_differ: differ, first_different: firstDifferent });
  }
  const positions = replies.reduce((sum, reply) => sum + reply.positions, 0);
  const share = positions ? replies.reduce((sum, reply) => sum + reply.ids_differ, 0) / positions : null;
  const shifts = Object.fromEntries(Object.entries(byShift).map(([shift, values]) => [shift, mean(values)]));
  const difference = distribution(informative);
  return {
    passed: informative.length > 0 && share <= parameters.max_ids_differ_share && Math.abs(difference.median) <= parameters.max_median_difference && shifts[0] < Math.min(shifts["-1"], shifts[1]),
    ids_differ_share: share, difference, difference_of_every_token: distribution(shared), difference_at_every_position_with_the_same_id: distribution(same), mean_absolute_difference_by_shift: shifts, replies,
  };
}

const BOILERPLATE = /<!doctype html>|<\/[a-z][a-z0-9]*>/gi;
const DECLARED = /\b(?:let|const|var|function|class)\s+([A-Za-z_$][\w$]*)/g;

/**
 * The entropies of boilerplate (each token after the first of an HTML doctype or closing tag, since the first is the
 * choice to write one) and of free choices (the first token of a reply, and of a name where a call first declares it).
 */
function controlOf(run, parameters) {
  const boilerplate = [];
  const firstWords = [];
  const names = [];
  for (const request of run.requests) {
    const tokens = generatedOf(request);
    if (!tokens.length) continue;
    firstWords.push(tokens[0].entropy);
    const joined = joinTokens(tokens);
    const text = joined.bytes.toString("latin1");
    for (const match of text.matchAll(BOILERPLATE)) {
      const { start, end } = joined.span(match.index, match.index + match[0].length);
      if (tokens[start].phase !== "tool_call") continue;
      for (let index = start + 1; index < end; index++) boilerplate.push(tokens[index].entropy);
    }
    const seen = new Set();
    for (const match of text.matchAll(DECLARED)) {
      const at = joined.tokenAt(match.index + match[0].length - match[1].length);
      if (tokens[at].phase !== "tool_call" || seen.has(match[1])) continue;
      seen.add(match[1]);
      names.push(tokens[at].entropy);
    }
  }
  const free = [...firstWords, ...names];
  const auc = free.length && boilerplate.length ? matchedAuc([{ events: free, controls: boilerplate }]) : null;
  const of = (values) => ({ tokens: values.length, entropy_median: median(values), entropy_q90: quantile(values, 0.9) });
  return { passed: auc !== null && auc >= parameters.min_control_auc, auc, boilerplate: of(boilerplate), free_choice: of(free), first_word_of_reply: of(firstWords), first_use_of_name: of(names) };
}

export function soundnessOf(run, parameters = SOUNDNESS) {
  const sanity = sanityOf(run, parameters);
  const consistency = consistencyOf(run, parameters);
  const control = controlOf(run, parameters);
  return { run: run.name, sound: sanity.passed && consistency.passed && control.passed, parameters, sanity, consistency, positive_control: control };
}

await runScript(import.meta.url, "<batch> <soundness folder> [--parameter value ...]", 2, (...args) => {
  const { places: [batch, folder], parameters } = parametersOf(args, SOUNDNESS);
  for (const run of openBatch(batch)) {
    const result = soundnessOf(run, parameters);
    writeJson(join(folder, `${run.name}.json`), result);
    console.log(`${run.name}: ${result.sound ? "sound" : "NOT SOUND"} (values ${result.sanity.passed}, two sides ${result.consistency.passed}, positive control ${result.positive_control.passed})`);
    if (!result.sound) process.exitCode = 1;
  }
});
