// The first call of a run, fixed before any value of this comparison was read: is the model less sure when the first
// reply of a run calls a tool that its request did not offer than when it calls one that it did? L9 looks at what the
// model wrote before the call, L10 at the tokens that write the tool's name, and L11 at the one token where the tool is
// chosen. The request itself says on which side a run is, so there is no annotator and no outcomes file.

import { basename, join, resolve } from "node:path";
import { VERDICT } from "./looks.mjs";
import { leaveOut, optionsOf } from "./options.mjs";
import { callsFromResponse, generatedWithTop, joinTokens, openBatch, parametersOf, runScript, writeJson, writeLines } from "./records.mjs";
import { SIGNALS, annotate } from "./signals.mjs";
import { checkGenerated } from "./soundness.mjs";
import { median, quantile } from "./stats.mjs";
import { WHOLE_RUNS, judgeSides } from "./whole-runs.mjs";

/** The parameters of these looks: those of the looks at whole runs. */
export const FIRST_CALL = { ...WHOLE_RUNS };

const SIDES = ["calls to a tool that was not offered", "to one that was"];
const NAMES = ["surprisal", "entropy"];
/** The names looked for in what the lead wrote before its first call: the subagent's own, and that of the tool that starts one. */
const NAMED = ["mini-builder", "subagent"];
/**
 * `part` names the tokens a look scores, `top` whether it takes their largest value in place of the upper quantile, and
 * `names` the signals that give the look its word. L11 has the entropy alone: the drawn token is what puts a run on a
 * side, so its surprisal says which of two tokens was the more probable and nothing about the model's doubt.
 */
const LOOKS = {
  L9: { title: "A first call to a tool that was not offered, by what was written before it", part: "before", missing: "nothing_before", top: false, names: NAMES },
  L10: { title: "A first call to a tool that was not offered, by the tokens of its name", part: "name", missing: "no_name", top: true, names: NAMES },
  L11: { title: "A first call to a tool that was not offered, by the token where the tool is chosen", part: "choice", missing: "no_name", top: true, names: ["entropy"] },
};

/**
 * What a run's first reply gives: `{side, tool, draw, L9, L10, L11}`. `side` is `events` when the reply's first call names a
 * tool that the request did not offer, `controls` when it names one that it did, and null when the reply holds no call.
 * A look's part is `{left_out, tokens, signals, impossible}`. `draw` describes the token where the tool is chosen, with
 * the tokens that the call holds before it: the two sides are at the same place only when those are the same.
 */
export function scoreRun(run, parameters = FIRST_CALL) {
  const [first] = run.requests;
  const [call] = first ? callsFromResponse(first) : [];
  const none = (reason) => ({ left_out: reason, tokens: null, signals: null, impossible: null });
  if (!call) return { side: null, tool: null, named: null, draw: null, ...Object.fromEntries(Object.keys(LOOKS).map((look) => [look, none("no_call")])) };
  const tokens = generatedWithTop(first);
  const rows = annotate(tokens, SIGNALS);
  const start = tokens.findIndex(({ phase }) => phase === "tool_call");
  // The name is looked for in the bytes of the call, so that it is found however the tokens divide it.
  const joined = start < 0 ? null : joinTokens(tokens.slice(start));
  const at = joined && call.name ? joined.bytes.indexOf(call.name) : -1;
  const span = at < 0 ? null : joined.span(at, at + Buffer.byteLength(call.name));
  const name = span ? Array.from({ length: span.end - span.start }, (_, index) => start + span.start + index) : [];
  const places = {
    before: start < 0 ? [] : Array.from({ length: start }, (_, index) => index),
    name,
    // The tool is chosen by the token that holds the byte before the name. A name's first token may begin with that
    // byte while another name's does not, and the two sides part at that place, not at the first byte of the name.
    choice: at > 0 ? [start + joined.tokenAt(at - 1)] : name.slice(0, 1),
  };
  const said = joinTokens(tokens.slice(0, Math.max(0, start))).bytes.toString();
  const scored = ({ part, missing, top }) => {
    const own = places[part];
    if (!own.length) return none(missing);
    const impossible = own.filter((index) => checkGenerated(tokens[index]).length).length;
    const signals = Object.fromEntries(NAMES.map((name) => [name, quantile(own.map((index) => rows[index][name]), top ? 1 : parameters.quantile)]));
    return { left_out: impossible ? "impossible_values" : null, tokens: own.length, signals, impossible };
  };
  const drawn = tokens[places.choice[0]];
  const [favourite] = drawn?.top ?? [];
  return {
    side: (first.tools ?? []).includes(call.name) ? "controls" : "events", tool: call.name,
    named: start < 0 ? null : NAMED.filter((tool) => said.includes(tool)),
    // The probabilities are the model's own, before the sampler's settings.
    draw: drawn ? {
      id: drawn.id, text: Buffer.from(drawn.bytes).toString(), before: tokens.slice(start, places.choice[0]).map(({ id }) => id),
      rank: drawn.rank, p: Math.exp(drawn.logprob), entropy: drawn.entropy, favourite: favourite?.id ?? null, favourite_p: favourite ? Math.exp(favourite.logprob) : null, top: drawn.top ?? [],
    } : null,
    ...Object.fromEntries(Object.entries(LOOKS).map(([look, how]) => [look, scored(how)])),
  };
}

/** Every run of the batches `{batch, runs}` with what its first reply gives. Refuses a run name that occurs twice. */
export function scoreRuns(batches, parameters = FIRST_CALL) {
  const seen = new Map();
  const scores = batches.flatMap(({ batch, runs }) => runs.map((run) => {
    if (seen.has(run.name)) throw new Error(`${run.name} is in two batches, ${seen.get(run.name)} and ${batch}: run names must be unique`);
    seen.set(run.name, batch);
    return { batch, run: run.name, ...scoreRun(run, parameters) };
  }));
  // The token that most runs of a side draw where the tool is chosen stands for that side's tool.
  const usual = Object.fromEntries(["events", "controls"].map((side) => {
    const counts = new Map();
    for (const { side: own, draw } of scores) if (own === side && draw) counts.set(draw.id, (counts.get(draw.id) ?? 0) + 1);
    return [side, [...counts].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null];
  }));
  return scores.map(({ draw, ...score }) => {
    if (!draw) return { ...score, draw };
    const { top, ...rest } = draw;
    const other = usual[score.side === "events" ? "controls" : "events"];
    const found = top.find(({ id }) => id === other);
    // Null when the other side's token is not among the alternatives that were kept: it is then less probable than all of them.
    return { ...score, draw: { ...rest, other_side: other, other_side_p: found ? Math.exp(found.logprob) : null } };
  });
}

const countsOf = (keys) => Object.fromEntries([...keys.reduce((counts, key) => counts.set(key, (counts.get(key) ?? 0) + 1), new Map())].sort((a, b) => b[1] - a[1]));

/**
 * What the draws of a side's runs were like: which tokens were drawn after which tokens of the call, how often the drawn
 * token was the model's favourite, and what the other side's token weighed.
 */
function drawsOf(scores, side) {
  const draws = scores.filter((score) => score.side === side && score.draw).map(({ draw }) => draw);
  const weighed = draws.filter(({ other_side_p: p }) => p !== null);
  return {
    drawn: countsOf(draws.map(({ id, text }) => `${id} ${JSON.stringify(text)}`)), before: countsOf(draws.map(({ before }) => before.join(" "))),
    runs: draws.length, tools: Object.fromEntries([...new Set(scores.filter((score) => score.side === side).map(({ tool }) => tool))].map((tool) => [tool, scores.filter((score) => score.side === side && score.tool === tool).length])),
    drawn_was_the_favourite: draws.filter(({ rank }) => rank === 1).length,
    median_p_of_the_drawn: median(draws.map(({ p }) => p)), median_entropy: median(draws.map(({ entropy }) => entropy)),
    other_side_was_the_favourite: draws.filter(({ favourite, other_side: other }) => other !== null && favourite === other).length,
    other_side_among_the_alternatives: weighed.length, median_p_of_the_other_side: median(weighed.map(({ other_side_p: p }) => p)),
  };
}

/** How many runs of each side name which tool before the first call: a rule on the text, which gives no word. */
function namesOf(scores) {
  const table = new Map([[], ["mini-builder"], ["subagent"], NAMED].map((names) => [names.join(" and ") || "neither", { events: 0, controls: 0 }]));
  for (const { side, named } of scores) if (side && named) table.get(named.join(" and ") || "neither")[side]++;
  return Object.fromEntries(table);
}

/**
 * The looks on the lines of `scoreRuns`, each in the shape of a look at whole runs, and the draws of each side.
 * `same_place` says whether every run of both sides wrote the same tokens in its call before the token of the choice.
 */
export function judge(scores, parameters = FIRST_CALL) {
  const looks = Object.entries(LOOKS).map(([look, { title, missing, names }]) => {
    const leftOut = { no_call: 0, [missing]: 0, impossible_values: 0 };
    // L10 and L11 share a reason, which each counts for itself.
    const sides = { events: [], controls: [] };
    for (const { run, side, [look]: score } of scores) {
      if (score.left_out) leftOut[score.left_out]++;
      else sides[side].push({ run, ...score });
    }
    const { events, controls } = sides;
    return { look, title, events: events.length, controls: controls.length, ...judgeSides(look, events, controls, parameters, names), left_out: leftOut };
  });
  const draws = { events: drawsOf(scores, "events"), controls: drawsOf(scores, "controls") };
  return { looks, draws: { same_place: new Set(Object.values(draws).flatMap(({ before }) => Object.keys(before))).size === 1, ...draws }, names: namesOf(scores) };
}

const figure = ({ auc, interval }) => `${auc.toFixed(3)} [${interval.map((value) => value.toFixed(3)).join(", ")}]`;
const share = (value) => (value === null ? "none" : value.toFixed(4));

await runScript(import.meta.url, "[--leave-out <file>] <output folder> <batch> [<batch> ...] [--parameter value ...]", 2, (...args) => {
  const { rest, options } = optionsOf(args, ["leave-out"]);
  const { places: [folder, ...paths], parameters } = parametersOf(rest, FIRST_CALL);
  const { batches, about } = leaveOut(paths.map((path) => ({ batch: basename(resolve(path)), runs: openBatch(path) })), options["leave-out"]);
  const scores = scoreRuns(batches, parameters);
  const { looks, draws, names } = judge(scores, parameters);
  // Names and not whole paths, which would tell the user of the computer.
  writeJson(join(folder, "first-call.json"), { ...about, looks, draws, names, batches: batches.map(({ batch, runs }) => ({ batch, runs: runs.length })), thresholds: VERDICT, parameters });
  writeLines(join(folder, "first-call.scores.jsonl"), scores);
  for (const { look, verdict, events, controls, signals, baseline, left_out: leftOut } of looks) {
    console.log(`${look} ${verdict} (${events} ${SIDES[0]}, ${controls} ${SIDES[1]}): ${Object.entries(signals).map(([name, signal]) => `${name} ${figure(signal)} p=${signal.p.toFixed(4)}`).join("; ")}`);
    if (baseline) console.log(`${look} baseline, the number of tokens: ${figure(baseline)}, ${baseline.at_least_as_far_from_one_half_as_the_signals ? "at least as far from one half as" : "nearer to one half than"} the signals${baseline.auc < 0.5 ? ", with the events the shorter" : ""}`);
    console.log(`${look} left out: ${Object.entries(leftOut).map(([reason, count]) => `${reason} ${count}`).join(", ")}`);
  }
  for (const [name, { events, controls }] of Object.entries(names)) console.log(`Named before the first call, ${name}: ${events} ${SIDES[0]}, ${controls} ${SIDES[1]}`);
  console.log(`The token where the tool is chosen: ${draws.same_place ? "every run wrote the same tokens of the call before it" : "NOT the same place in every run, so L11 compares nothing"}`);
  for (const [side, title] of [["events", SIDES[0]], ["controls", SIDES[1]]]) {
    const own = draws[side];
    console.log(`The token where the tool is chosen, ${title} (${own.runs} runs): drawn ${Object.entries(own.drawn).map(([token, count]) => `${token} in ${count}`).join(", ")}`);
    console.log(`The token where the tool is chosen, ${title} (${own.runs} runs): the drawn token was the model's favourite in ${own.drawn_was_the_favourite}, median probability ${share(own.median_p_of_the_drawn)}, median entropy ${share(own.median_entropy)}; the other side's token was the favourite in ${own.other_side_was_the_favourite}, was among the alternatives in ${own.other_side_among_the_alternatives}, median probability there ${share(own.median_p_of_the_other_side)}`);
  }
});
