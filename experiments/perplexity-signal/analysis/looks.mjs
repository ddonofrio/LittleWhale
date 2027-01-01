// Steps 3 and 4 of the procedure: the five looks, fixed in advance, and what counts. Each look gives items, one per
// event, with the event's scores and those of its controls, and a way to draw the same items with the events' positions
// shuffled. A higher score is always the expected direction.

import { existsSync } from "node:fs";
import { join } from "node:path";
import { readFrozen } from "./events.mjs";
import { generatedOf, joinTokens, openBatch, parametersOf, readJson, runScript, writeJson, writeLines } from "./records.mjs";
import { SIGNALS, annotate, toolResults } from "./signals.mjs";
import { bootstrapAuc, matchedAuc, mean, percentileInterval, permutationP, quantile, random, sampleWithout } from "./stats.mjs";

export const LOOKS = {
  quantile: SIGNALS.quantile, // the upper quantile of L1, L2 and L3
  unlucky_entropy: SIGNALS.unlucky_entropy, // L4: the places where the model was sure
  seed: "1",
  window: 64, // L1 and L5: the tokens up to the anchor, itself included; L4: how far an event may follow; L3: the first tokens of a result
  controls: 5, // controls drawn per event in L1, L4 and L5; L2 and L3 use every control there is
  place_tolerance: 0.15, // a similar place: the share of the reply before the token differs by at most this
  window_ratio: 0.75, // a control's window, short at the start of a reply, has at least this share of the event's length, and the reverse
  bootstrap: 2000,
  permutations: 2000,
};
/** Fixed by step 4 of the procedure, so not parameters. */
export const VERDICT = { auc: 0.65, interval: 0.95, p: 0.01, groups: 2, events: 30 };

export const VISIBLE = "visible";
export const NOISE = "noise";
export const TOO_FEW = "not enough events";

/**
 * The groups of runs that have to agree on the direction: each run alone up to three runs, as the rule was written, and
 * with more runs three groups of consecutive runs, as even in size as they can be. The key is the group's name.
 */
export function groupsOf(runs) {
  const sorted = [...runs].sort((a, b) => a.slice(4) - b.slice(4));
  if (sorted.length <= 3) return Object.fromEntries(sorted.map((run) => [run, [run]]));
  const groups = {};
  for (let part = 0, from = 0; part < 3; part++) {
    const size = Math.floor(sorted.length / 3) + (part < sorted.length % 3 ? 1 : 0);
    groups[`${sorted[from]} to ${sorted[from + size - 1]}`] = sorted.slice(from, from + size);
    from += size;
  }
  return groups;
}

/**
 * A look's word. `p`, `auc`, the interval and the groups are of one signal; one signal that meets everything is enough.
 * `least` is how many events the look needs; a look whose unit is not the event names its own.
 */
export function verdictOfLook(events, signals, least = VERDICT.events) {
  if (events < least) return TOO_FEW;
  const meets = ({ auc, interval, p, by_group: byGroup }) =>
    auc >= VERDICT.auc && (interval[0] > 0.5 || interval[1] < 0.5) && p < VERDICT.p && Object.values(byGroup).filter((value) => value !== null && value > 0.5).length >= VERDICT.groups;
  return Object.values(signals).some(meets) ? VISIBLE : NOISE;
}

/**
 * The word of the batch is that of the looks that had events enough: visible when one of them is, noise when none is.
 * It is "not enough events" only when no look had enough. The result names the looks that had too few beside it.
 */
export function verdictOf(words) {
  if (words.includes(VISIBLE)) return VISIBLE;
  return words.includes(NOISE) ? NOISE : TOO_FEW;
}

// The replies, and where the events lie in them.

/** Every reply with its tokens' signals, its events, and `covered`: how many tokens before each one are near an event. */
export function prepare(runs, { agreed, disputed }, parameters) {
  const replies = [];
  const byKey = new Map();
  for (const run of runs) {
    for (const request of run.requests) {
      const tokens = generatedOf(request);
      if (!tokens.length) continue;
      const reply = { run: run.name, request: request.n, agent: request.agent, tokens, rows: annotate(tokens, { ...SIGNALS, ...parameters }), events: [], all: [] };
      byKey.set(`${run.name}:${request.n}`, reply);
      replies.push(reply);
    }
  }
  for (const [list, isAgreed] of [[agreed, true], [disputed, false]]) {
    for (const event of list) {
      if (event.side !== "generated") continue;
      const reply = byKey.get(`${event.run}:${event.request}`);
      reply.all.push(event);
      if (isAgreed) reply.events.push(event);
    }
  }
  for (const reply of replies) {
    // An event's own window, up to its anchor, is no control either.
    const near = new Uint8Array(reply.rows.length);
    for (const { anchor, outer } of reply.all) near.fill(1, Math.max(0, Math.min(outer.start, anchor - parameters.window + 1)), outer.end);
    reply.covered = [0];
    near.forEach((value, index) => reply.covered.push(reply.covered[index] + value));
  }
  return replies;
}

const isOf = (event, types) => event.types.every((type) => types.includes(type));
const placeOf = (reply, at) => at / Math.max(1, reply.rows.length - 1);
const lengthAt = (at, window) => Math.min(window, at + 1);

/**
 * The places controls are drawn from: tokens of the same run, agent, phase and token group, at a similar place in the
 * reply. `accepts(reply, at)` says which tokens may be controls at all.
 */
export function controlPool(replies, parameters, accepts) {
  const groups = new Map();
  const keyOf = (reply, at) => `${reply.run}\n${reply.agent}\n${reply.rows[at].phase}\n${reply.rows[at].group}`;
  for (const reply of replies) {
    for (let at = 0; at < reply.rows.length; at++) {
      if (!accepts(reply, at)) continue;
      const key = keyOf(reply, at);
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push({ reply, at, place: placeOf(reply, at) });
    }
  }
  for (const group of groups.values()) group.sort((a, b) => a.place - b.place);
  const firstFrom = (group, place) => {
    let low = 0;
    let high = group.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (group[middle].place < place) low = middle + 1;
      else high = middle;
    }
    return low;
  };
  const { window, window_ratio: ratio, place_tolerance: tolerance, controls } = parameters;
  /** Up to `controls` places like `at`, whose windows overlap neither its own nor each other's when `apart`. */
  return (reply, at, next, apart) => {
    const group = groups.get(keyOf(reply, at)) ?? [];
    const place = placeOf(reply, at);
    const from = firstFrom(group, place - tolerance);
    const count = firstFrom(group, place + tolerance + 1e-12) - from;
    const length = lengthAt(at, window);
    const taken = [{ reply, at }];
    let tries = 0;
    for (const index of sampleWithout(count, next)) {
      if (taken.length > controls || ++tries > 2000) break;
      const candidate = group[from + index];
      const own = lengthAt(candidate.at, window);
      if (apart && Math.min(own, length) < ratio * Math.max(own, length)) continue;
      if (taken.some((other) => other.reply === candidate.reply && Math.abs(other.at - candidate.at) < (apart ? window : 1))) continue;
      taken.push(candidate);
    }
    return taken.slice(1);
  };
}

/** The positions an event can be shuffled to: the tokens of its reply with the phase of its anchor. */
function shuffledPlace(reply, at, next) {
  const places = (reply.byPhase ??= Map.groupBy(reply.rows.keys(), (index) => reply.rows[index].phase)).get(reply.rows[at].phase);
  return places[Math.floor(next() * places.length)];
}

/** L1 and L5: one window per event, up to its anchor, against the windows of matched places outside any event. */
function windowLook(replies, events, scores, parameters, next) {
  const pool = controlPool(replies, parameters, (reply, at) => reply.covered[at + 1] === reply.covered[Math.max(0, at + 1 - parameters.window)]);
  const cache = new Map();
  const scoreOf = (name, { reply, at }) => {
    const key = `${name}:${reply.run}:${reply.request}`;
    if (!cache.has(key)) cache.set(key, new Map());
    const known = cache.get(key);
    if (!known.has(at)) known.set(at, scores[name](reply.rows.slice(Math.max(0, at + 1 - parameters.window), at + 1)));
    return known.get(at);
  };
  const itemOf = (event, place, stream) => {
    const controls = pool(place.reply, place.at, stream, true);
    if (!controls.length) return null;
    return { run: event.reply.run, request: event.reply.request, at: place.at, signals: Object.fromEntries(Object.keys(scores).map((name) => [name, { events: [scoreOf(name, place)], controls: controls.map((control) => scoreOf(name, control)) }])) };
  };
  const drawn = events.map((event) => itemOf(event, event, next));
  const kept = events.filter((_, index) => drawn[index]);
  return {
    items: drawn.filter(Boolean),
    left_out: { events_without_controls: events.length - kept.length },
    shuffle: (stream) => kept.flatMap((event) => {
      // A place with no control of its own is drawn again, a few times.
      for (let tries = 0; tries < 10; tries++) {
        const item = itemOf(event, { reply: event.reply, at: shuffledPlace(event.reply, event.at, stream) }, stream);
        if (item) return [item];
      }
      return [];
    }),
  };
}

/** As many of the list as it has, drawn with replacement. */
export const drawAgain = (list, next) => list.map(() => list[Math.floor(next() * list.length)]);

const eventsAt = (replies, types, at) => replies.flatMap((reply) => reply.events.filter((event) => isOf(event, types)).map((event) => ({ reply, at: at(event) })));
const upper = (rows, name, q) => quantile(rows.map((row) => row[name]), q);

function look1(context, parameters, next) {
  return windowLook(context.replies, eventsAt(context.replies, ["bad_call", "false_belief", "drift"], (event) => event.anchor), {
    entropy: (rows) => upper(rows, "entropy", parameters.quantile),
    surprisal: (rows) => upper(rows, "surprisal", parameters.quantile),
  }, parameters, next);
}

function look5(context, parameters, next) {
  return windowLook(context.replies, eventsAt(context.replies, ["loop"], (event) => event.end - 1), {
    low_surprisal: (rows) => -mean(rows.map((row) => row.surprisal)),
  }, parameters, next);
}

/** The parameter values of a reply's calls, each as the tokens `[start, end)` it stands in. */
export function argumentsOf(tokens) {
  const start = tokens.findIndex((token) => token.phase === "tool_call");
  if (start < 0) return [];
  const calls = tokens.slice(start).filter((token) => token.phase === "tool_call");
  const joined = joinTokens(calls);
  return [...joined.bytes.toString("latin1").matchAll(/<parameter=([^>\n]*)>\n([\s\S]*?)(?=\n<\/parameter>|$)/g)].flatMap((match) => {
    const from = match.index + match[0].length - match[2].length;
    const span = joined.span(from, match.index + match[0].length);
    return span ? [{ name: match[1], start: start + span.start, end: start + span.end }] : [];
  });
}

/** The lines of an argument that say something, each as its tokens; a token belongs to the line its first visible character is on. */
export function linesOf(reply, { start, end }) {
  const lines = [];
  let line = 0;
  for (let at = start; at < end; at++) {
    const text = Buffer.from(reply.tokens[at].bytes).toString("latin1");
    const visible = text.search(/\S/);
    const before = visible < 0 ? 0 : text.slice(0, visible).split("\n").length - 1;
    (lines[line + before] ??= []).push(at);
    line += text.split("\n").length - 1;
  }
  return lines.filter((tokens) => tokens?.some((at) => reply.rows[at].group === "content"));
}

/** L2: the lines of a defect against the other lines of the same written text. */
function look2(context, parameters) {
  const files = [];
  let outside = 0;
  for (const reply of context.replies) {
    const spans = argumentsOf(reply.tokens);
    const defects = reply.events.filter((event) => isOf(event, ["defect"])).map((event) => ({ event, file: spans.find((span) => event.start < span.end && event.end > span.start) }));
    outside += defects.filter(({ file }) => !file).length;
    for (const span of spans) {
      const own = defects.filter(({ file }) => file === span).map(({ event }) => event);
      if (!own.length) continue;
      const touches = (tokens, from, to) => tokens.some((at) => at >= from && at < to && reply.rows[at].group === "content");
      const lines = linesOf(reply, span)
        .map((tokens) => ({ tokens, defects: own.filter((event) => touches(tokens, event.start, event.end)) }))
        // A line only one annotator marked, or of another event, is neither a defect nor a control.
        .filter((line) => line.defects.length || !reply.all.some((event) => touches(line.tokens, event.outer.start, event.outer.end)));
      for (const line of lines) {
        const rows = line.tokens.map((at) => reply.rows[at]);
        line.signals = { surprisal: upper(rows, "surprisal", parameters.quantile), entropy: upper(rows, "entropy", parameters.quantile) };
      }
      const marked = own.map((event) => lines.flatMap((line, index) => (line.defects.includes(event) ? [index] : [])));
      const usable = marked.filter((indexes) => indexes.length);
      outside += marked.length - usable.length;
      if (usable.length) files.push({ reply, lines, marked: usable });
    }
  }
  const itemsOf = ({ reply, lines }, marked) => {
    const taken = new Set(marked.flat());
    const controls = lines.filter((_, index) => !taken.has(index));
    if (!controls.length) return null;
    return marked.map((indexes) => ({
      run: reply.run, request: reply.request, at: lines[indexes[0]].tokens[0],
      signals: Object.fromEntries(["surprisal", "entropy"].map((name) => [name, { events: indexes.map((index) => lines[index].signals[name]), controls: controls.map((line) => line.signals[name]) }])),
    }));
  };
  const drawn = files.map((file) => itemsOf(file, file.marked));
  const kept = files.filter((_, index) => drawn[index]);
  return {
    items: drawn.filter(Boolean).flat(),
    left_out: { defects_outside_written_text: outside, events_without_controls: files.filter((_, index) => !drawn[index]).reduce((sum, file) => sum + file.marked.length, 0) },
    // The controls of a file serve all its defects, so an interval needs them drawn again too: the files first, as a
    // file often has one defect, then the defects and the other lines of each.
    resample: (stream) => drawAgain(kept, stream).flatMap((file) => {
      const taken = new Set(file.marked.flat());
      const controls = drawAgain(file.lines.filter((_, index) => !taken.has(index)), stream);
      return drawAgain(file.marked, stream).map((indexes) => ({
        run: file.reply.run,
        signals: Object.fromEntries(["surprisal", "entropy"].map((name) => [name, { events: indexes.map((index) => file.lines[index].signals[name]), controls: controls.map((line) => line.signals[name]) }])),
      }));
    }),
    // Each defect moves, as a block of as many lines, to another place in its file.
    shuffle: (stream) => kept.flatMap((file) => {
      for (let tries = 0; tries < 10; tries++) {
        const items = itemsOf(file, file.marked.map(({ length }) => {
          const first = Math.floor(stream() * (file.lines.length - length + 1));
          return Array.from({ length }, (_, index) => first + index);
        }));
        if (items) return items;
      }
      return itemsOf(file, file.marked);
    }),
  };
}

/** L3: the tool results marked as an error against the others of the same run and agent. */
function look3(context, parameters) {
  const results = [];
  const leftOut = { results_not_found_in_a_replay: 0, results_disputed_or_of_another_event: 0 };
  for (const run of context.runs) {
    for (const { request, source, rows } of toolResults(run)) {
      if (!rows) {
        leftOut.results_not_found_in_a_replay++;
        continue;
      }
      const on = (event) => event.side === "read" && event.run === run.name && event.request === source.n && event.start <= rows.at(-1).position && event.end > rows[0].position;
      const failed = context.agreed.some((event) => on(event) && isOf(event, ["bad_call"]));
      if (!failed && [...context.agreed, ...context.disputed].some(on)) {
        leftOut.results_disputed_or_of_another_event++;
        continue;
      }
      const read = rows.slice(0, parameters.window).map((row) => row.surprisal);
      results.push({ run: run.name, request: request.n, at: rows[0].position, group: `${run.name}\n${request.agent}`, failed, signals: { surprisal_mean: mean(read), surprisal_quantile: quantile(read, parameters.quantile) } });
    }
  }
  const groups = [...Map.groupBy(results, (result) => result.group).values()];
  const usable = groups.filter((group) => new Set(group.map((result) => result.failed)).size === 2);
  const itemsOf = (group, failed) => group.filter((_, index) => failed[index]).map((result) => ({
    run: result.run, request: result.request, at: result.at,
    signals: Object.fromEntries(Object.keys(result.signals).map((name) => [name, { events: [result.signals[name]], controls: group.filter((_, index) => !failed[index]).map((other) => other.signals[name]) }])),
  }));
  leftOut.events_without_controls = groups.filter((group) => !usable.includes(group)).flat().filter((result) => result.failed).length;
  return {
    items: usable.flatMap((group) => itemsOf(group, group.map((result) => result.failed))),
    left_out: leftOut,
    // The good results of a run and agent serve all its errors, so an interval needs both kinds drawn again.
    resample: (stream) => usable.flatMap((group) => {
      const drawn = [true, false].flatMap((failed) => drawAgain(group.filter((result) => result.failed === failed), stream));
      return itemsOf(drawn, drawn.map((result) => result.failed));
    }),
    // A result has no phase to move within: the label of error moves among the results of the same run and agent.
    shuffle: (stream) => usable.flatMap((group) => {
      const order = [...sampleWithout(group.length, stream)];
      return itemsOf(group, order.map((index) => group[index].failed));
    }),
  };
}

/** L4: whether an event starts within the window after an unlucky draw, against after a favourite where the model was as sure. */
function look4(context, parameters, next) {
  const negative = (event) => !event.types.includes("recovery");
  const inArguments = new Map(context.replies.map((reply) => {
    const inside = new Uint8Array(reply.rows.length);
    for (const { start, end } of argumentsOf(reply.tokens)) inside.fill(1, start, end);
    return [reply, inside];
  }));
  const sure = (reply, at) => inArguments.get(reply)[at] && reply.rows[at].entropy <= parameters.unlucky_entropy;
  const pool = controlPool(context.replies, parameters, (reply, at) => sure(reply, at) && reply.rows[at].rank === 1);
  const draws = context.replies.flatMap((reply) => [...reply.rows.keys()].filter((at) => sure(reply, at) && reply.rows[at].rank > 1).map((at) => ({ reply, at, controls: pool(reply, at, next, false) })));
  const followers = context.replies.flatMap((reply) => reply.events.filter((event) => negative(event) && reply.rows[event.anchor].phase === "tool_call")
    .map((event) => ({ reply, at: event.anchor, length: event.outer.end - event.anchor })));

  const itemsFor = (events) => {
    // 1: an event starts at the token or within the window after it; 0: none does; null: the token lies inside an event.
    const state = new Map(context.replies.map((reply) => [reply, new Int8Array(reply.rows.length)]));
    for (const { reply, at } of events) state.get(reply).fill(1, Math.max(0, at - parameters.window), at + 1);
    for (const { reply, at, length } of events) state.get(reply).fill(-1, at + 1, at + length);
    const scoreOf = ({ reply, at }) => state.get(reply)[at];
    return draws.flatMap((draw) => {
      const controls = draw.controls.map(scoreOf).filter((score) => score >= 0);
      if (scoreOf(draw) < 0 || !controls.length) return [];
      return [{ run: draw.reply.run, request: draw.reply.request, at: draw.at, signals: { followed_by_event: { events: [scoreOf(draw)], controls } } }];
    });
  };
  const items = itemsFor(followers);
  const rate = (side) => mean(items.map((item) => mean(item.signals.followed_by_event[side])));
  return {
    items,
    // Unlucky draws are many: without events that could follow them, the look has seen nothing.
    events: Math.min(items.length, followers.length),
    details: { unlucky_draws: items.length, events_in_calls: followers.length, share_followed_after_unlucky: rate("events"), share_followed_after_favourite: rate("controls") },
    left_out: { draws_inside_an_event_or_without_controls: draws.length - items.length },
    shuffle: (stream) => itemsFor(followers.map((event) => ({ ...event, at: shuffledPlace(event.reply, event.at, stream) }))),
  };
}

const TITLES = {
  L1: ["Start of a bad call, false belief or drift", look1],
  L2: ["Defect lines in the written code", look2],
  L3: ["Tool results that came back as an error", look3],
  L4: ["Unlucky draws inside tool-call arguments and code", look4],
  L5: ["Loops", look5],
};

function judge(name, context, parameters) {
  const [title, look] = TITLES[name];
  const seeded = (purpose) => random(`${parameters.seed}:${name}:${purpose}`);
  const { items, events = items.length, left_out: leftOut, details, shuffle, resample } = look(context, parameters, seeded("controls"));
  const base = { look: name, title, events, left_out: leftOut, ...(details && { details }) };
  if (!items.length) return { result: { ...base, verdict: TOO_FEW, signals: {} }, items };
  const names = Object.keys(items[0].signals);
  const only = (list, signal) => list.map((item) => item.signals[signal]);
  // The two signals of a look share its p: a signal is compared with the best signal of each shuffle.
  const next = seeded("permutation");
  const best = [];
  for (let round = 0; round < parameters.permutations; round++) {
    const shuffled = shuffle(next);
    // A shuffle that leaves nothing to compare counts as one that found nothing.
    best.push(Math.max(...names.map((signal) => matchedAuc(only(shuffled, signal)) ?? 0.5)));
  }
  const runs = context.runs.map((run) => run.name);
  // Where every event has controls of its own, the events are drawn again, each with its controls. Where events share
  // their controls (L2, L3), the look draws both again: events alone would give too narrow an interval.
  const stream = seeded("bootstrap");
  const again = resample && Array.from({ length: parameters.bootstrap }, () => resample(stream));
  const areas = (signal) => (again ? again.map((drawn) => matchedAuc(only(drawn, signal))).filter((area) => area !== null) : bootstrapAuc(only(items, signal), parameters.bootstrap, seeded(`bootstrap:${signal}`)));
  const signals = Object.fromEntries(names.map((signal) => {
    const auc = matchedAuc(only(items, signal));
    return [signal, {
      auc,
      // As far from one half as "visible" asks, but the other way: a lead to report, never a result.
      opposite_direction: auc <= 1 - VERDICT.auc,
      interval: percentileInterval(areas(signal), VERDICT.interval),
      p: permutationP(auc, best),
      by_group: Object.fromEntries(Object.entries(groupsOf(runs)).map(([group, members]) => [group, matchedAuc(only(items.filter((item) => members.includes(item.run)), signal))])),
      by_run: Object.fromEntries(runs.map((run) => [run, matchedAuc(only(items.filter((item) => item.run === run), signal))])),
    }];
  }));
  return { result: { ...base, verdict: verdictOfLook(events, signals), signals }, items };
}

export function runLooks(runs, markings, parameters = LOOKS) {
  const context = { runs, ...markings, replies: prepare(runs, markings, parameters) };
  const judged = Object.keys(TITLES).map((name) => judge(name, context, parameters));
  const looks = judged.map(({ result }) => result);
  const count = (events, typesOf) => { const counts = {}; for (const event of events) { const key = typesOf(event); counts[key] = (counts[key] ?? 0) + 1; } return counts; };
  return {
    result: {
      verdict: verdictOf(looks.map((look) => look.verdict)),
      visible: looks.filter((look) => look.verdict === VISIBLE).map((look) => look.look),
      not_enough_events: looks.filter((look) => look.verdict === TOO_FEW).map((look) => look.look),
      thresholds: VERDICT, parameters, freeze: markings.freeze,
      events: { agreed: count(markings.agreed, (event) => event.types.join(" / ")), disputed: count(markings.disputed, (event) => event.type) },
      looks,
    },
    scores: judged.flatMap(({ result, items }) => items.map((item) => ({ look: result.look, ...item }))),
  };
}

/** Refuses runs whose soundness was not checked or failed: step 0 comes before any analysis. */
export function requireSound(runs, folder) {
  for (const run of runs) {
    const file = join(folder, `${run.name}.json`);
    if (!existsSync(file)) throw new Error(`${run.name} has no soundness result in ${folder}: run soundness.mjs first`);
    if (!readJson(file).sound) throw new Error(`${run.name} is not sound: see ${file}`);
  }
}

await runScript(import.meta.url, "<batch> <markings folder> <soundness folder> <looks folder> [--parameter value ...]", 4, (...args) => {
  const { places: [batch, markings, soundness, folder], parameters } = parametersOf(args, LOOKS);
  const runs = openBatch(batch);
  const frozen = readFrozen(runs, markings);
  requireSound(runs, soundness);
  const { result, scores } = runLooks(runs, frozen, parameters);
  writeJson(join(folder, "looks.json"), result);
  writeLines(join(folder, "scores.jsonl"), scores);
  for (const look of result.looks) {
    console.log(`${look.look} ${look.verdict} (${look.events} events): ${Object.entries(look.signals).map(([name, { auc, interval, p }]) => `${name} ${auc.toFixed(3)} [${interval.map((value) => value.toFixed(3)).join(", ")}] p=${p.toFixed(4)}`).join("; ")}`);
  }
  console.log(`Verdict: ${result.verdict}`);
});
