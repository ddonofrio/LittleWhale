// The looks at the line of the fault, fixed after the first recorded runs were explored and before any value of the batch
// they judge was read: in a game that fails, is the model less sure somewhere in the line that holds the fault than in
// other lines? T1 compares that line with the unmarked lines of the same kind and a like length of the same write, and T2
// with the most similar line of each game that passes. The score is the line's largest entropy, and the unit is the game:
// with --task, the program of that task.

import { basename, join, resolve } from "node:path";
import { readFileSync } from "node:fs";
import { CLASSES, bestLike, linesOfText, writesOf } from "./code-lines.mjs";
import { EXPLORATIONS, SCORES, exploredBy, exploredOf, peaksOf, producedOf, rowOf, scoreBy, waysOf } from "./explorations.mjs";
import { batchesOf, batchesRead, classedOf, countsOf, failedOf, isLine, readLineMarks, trimmedLines } from "./line-marks.mjs";
import { LOOKS, TOO_FEW, VERDICT, groupsOf, verdictOfLook } from "./looks.mjs";
import { optionsOf, taskAbout } from "./options.mjs";
import { parametersOf, runScript, writeJson, writeLines } from "./records.mjs";
import { mean, percentileInterval, permutationP, random, sampleWithout } from "./stats.mjs";
import { classOf } from "./whole-runs.mjs";

/** `mended` names the games, by number, that pass once their marked lines are changed; they get T1 apart. */
export const FAULT_LINE = { like_length: 1.5, least_controls: 3, likeness: 0.6, least_passed: 10, least_games: 20, mended: [], seed: LOOKS.seed, bootstrap: LOOKS.bootstrap, permutations: LOOKS.permutations };

const SIGNALS = ["entropy", "surprisal"];
const TITLES = {
  T1: "The line of the fault, against the unmarked lines of its write of the same kind and a like length",
  T2: "The line of the fault, against the most similar line of each game that passes",
};
const ANNOTATORS = ["a", "b", "both"];

/** The area of one score against its controls, a tie counting one half; `weights` says how often each control counts. */
export function areaAmong(score, controls, weights = null) {
  let below = 0;
  let total = 0;
  controls.forEach((control, index) => {
    const weight = weights ? weights[index] : 1;
    total += weight;
    below += control < score ? weight : control === score ? weight / 2 : 0;
  });
  return total ? below / total : null;
}

/** The line of a write that holds the text, the nearest to `number` and the first of two as near; undefined when none does. */
export const holding = (lines, text, number) => lines.filter((line) => line.text === text).sort((a, b) => Math.abs(a.number - number) - Math.abs(b.number - number) || a.number - b.number)[0];
/** Where a line was first written: the first whole write that holds its text, and its line there. */
export function firstWritten(writes, text, number) {
  for (const write of writes) {
    const line = holding(write.lines, text, number);
    if (line) return { write, line };
  }
  return null;
}
export const usable = (line) => line.code && line.tokens > 0 && !line.impossible;
const valuesOf = ({ number, place, tokens, entropy, surprisal, off_favourite, classes, ...more }) => ({ number, place, tokens, entropy, surprisal, off_favourite, classes, ...exploredOf(more) });

/** The most similar line of a passed game to a text, which an exploration asks for again. */
const similar = new WeakMap();
function mostSimilar(run, lines, like, floor) {
  if (!similar.has(run)) similar.set(run, new Map());
  const known = similar.get(run);
  const key = `${floor}:${like}`;
  if (!known.has(key)) known.set(key, bestLike(like, lines, floor));
  return known.get(key);
}

/** The most similar line of each passed game to a text, scored where that game first wrote it; a game without one is absent. */
function alikeIn(passed, like, parameters) {
  return passed.flatMap(({ run, opened, lines, writes }) => {
    const best = mostSimilar(opened, lines, like, parameters.likeness);
    const line = best && firstWritten(writes, best.text, best.number)?.line;
    return line && usable(line) ? [{ run, ...valuesOf(line) }] : [];
  });
}

/** The other lines of a write that a line is compared with in T1: of its kind, and with a like number of tokens. */
export function likeLines(line, others, parameters) {
  const kind = others.filter((other) => other.kind === line.kind);
  return { kind, near: kind.filter((other) => Math.max(other.tokens, line.tokens) <= parameters.like_length * Math.min(other.tokens, line.tokens)) };
}

/** The events of one list of marked lines: where each was written, its values, and its controls in both looks. */
function eventsOf(mark, lines, numbers, writes, excluded, alike, parameters) {
  const leftOut = { missing: 0, not_sure: 0, in_no_whole_write: 0, no_code: 0, impossible_values: 0 };
  const events = [];
  for (const number of [...numbers.all].sort((a, b) => a - b)) {
    if (!numbers.sure.has(number)) {
      leftOut[numbers.missing.has(number) ? "missing" : "not_sure"]++;
      continue;
    }
    const found = firstWritten(writes, lines[number - 1], number);
    if (!found || !found.line.code || !found.line.tokens) {
      leftOut[found ? "no_code" : "in_no_whole_write"]++;
      continue;
    }
    const { write, line } = found;
    if (line.impossible) {
      leftOut.impossible_values++;
      continue;
    }
    if (events.some((event) => event.write === write && event.written_at === line.number)) continue;
    const others = write.lines.filter((other) => usable(other) && !excluded.get(write).has(other.number));
    const { kind, near } = likeLines(line, others, parameters);
    const passed = alike(line.like);
    const controlled = (controls, least, reason) => ({ left_out: controls.length < least ? reason : null, controls: controls.map(valuesOf) });
    events.push({
      line: number, request: write.request, text: line.text, kind: line.kind, ...valuesOf(line), written_at: line.number, write,
      T1: controlled(near, parameters.least_controls, "few_controls"),
      any_length: controlled(kind, parameters.least_controls, "few_controls"),
      any_line: controlled(others, parameters.least_controls, "few_controls"),
      T2: { left_out: passed.length < parameters.least_passed ? "few_passed_games" : null, controls: passed },
    });
  }
  return { events, left_out: leftOut };
}

/**
 * The lines that the check of a task took from a compiler or a sanitizer, as marks by run in the place of an annotator's.
 * Their numbers are of the file as the run left it.
 */
export function machineMarks(batches) {
  const outcomes = new Map(batches.flatMap((batch) => [...batch.outcomes]));
  return new Map(failedOf(batches).map((run) => {
    const lines = trimmedLines(readFileSync(join(run.folder, "environment", run.task.file), "utf8"));
    const { machine_lines: named } = outcomes.get(run.name);
    if (!Array.isArray(named)) throw new Error(`The outcome of ${run.name} has no machine_lines: its task has no such check`);
    const strange = named.filter((line) => !isLine(line, lines.length));
    if (strange.length) throw new Error(`${run.name}: line ${strange.join(", ")} is not in a file of ${lines.length} lines`);
    return [run.name, { lines, a: { all: new Set(named), sure: new Set(named), missing: new Set() }, b: null }];
  }));
}

/** Every failed game with the events of each annotator, and the lines of its write that the figures beside the looks need. An exploration reads the writes in its own way. */
export function scoreGames(batches, marks, parameters = FAULT_LINE, readWrites = writesOf) {
  const seen = new Set();
  const classed = batches.flatMap(({ batch, path, runs, outcomes }) => runs.map((run) => {
    if (seen.has(run.name)) throw new Error(`${run.name} is in two batches: run names must be unique`);
    seen.add(run.name);
    return { batch: batch ?? basename(resolve(path)), run, name: classOf(outcomes.get(run.name)) };
  }));
  const passed = classed.filter(({ name }) => name === "passed").map(({ run }) => ({
    run: run.name, opened: run, lines: linesOfText(readFileSync(join(run.folder, "environment", run.task.file), "utf8"), run.task.language).filter(({ code }) => code), writes: readWrites(run),
  }));
  const known = new Map();
  const alike = (like) => {
    if (!known.has(like)) known.set(like, alikeIn(passed, like, parameters));
    return known.get(like);
  };
  const games = classed.filter(({ name }) => name === "failed").map(({ batch, run }) => {
    const mark = marks.get(run.name);
    const writes = readWrites(run);
    // A marked line is no control in any write, whoever marked it and however sure.
    const all = [...new Set([...mark.a.all, ...(mark.b?.all ?? [])])];
    const excluded = new Map(writes.map((write) => [write, new Set(all.map((number) => holding(write.lines, mark.lines[number - 1], number)?.number))]));
    const both = mark.b && { all: new Set([...mark.a.sure].filter((line) => mark.b.sure.has(line))), missing: new Set() };
    const of = (numbers) => numbers && eventsOf(mark, mark.lines, numbers, writes, excluded, alike, parameters);
    const game = { batch, run: run.name, a: of(mark.a), b: of(mark.b), both: of(both && { ...both, sure: both.all }) };
    // The write that holds the most events, the first of several, stands for the game.
    const held = writes.map((write) => game.a.events.filter((event) => event.write === write).length);
    const main = writes[held.indexOf(Math.max(...held))];
    const code = main?.lines.filter(usable) ?? [];
    const own = new Set(game.a.events.filter(({ write }) => write === main).map(({ written_at: number }) => number));
    game.code = code.map((line) => ({ ...valuesOf(line), event: own.has(line.number) }));
    // As many lines without a fault as the game has events in T2, drawn in an order fixed by the seed.
    const wanted = game.a.events.filter(({ T2 }) => !T2.left_out).length;
    const others = code.filter((line) => !excluded.get(main).has(line.number));
    game.unmarked = [];
    for (const index of sampleWithout(others.length, random(`${parameters.seed}:unmarked:${run.name}`))) {
      if (game.unmarked.length >= wanted) break;
      const controls = alike(others[index].like);
      if (controls.length >= parameters.least_passed) game.unmarked.push({ ...valuesOf(others[index]), T2: { left_out: null, controls } });
    }
    for (const who of ANNOTATORS) for (const event of game[who]?.events ?? []) delete event.write;
    return game;
  });
  return { games, passed: passed.map(({ run }) => run) };
}

export const byGame = (items, value) => [...Map.groupBy(items, ({ run }) => run).values()].map((own) => mean(own.map(value).filter((one) => one !== null))).filter((one) => one !== null);

/**
 * The figures of a comparison over its items `{run, score, controls}`: the area of an item, the mean over a game's, and
 * the mean over the games. The interval draws the games again and, where the controls are of other games (`owners`, the
 * names of those games), them too. The permutation draws each event's line among itself and its controls.
 */
export function figuresOf(items, purpose, parameters, owners = null) {
  if (!items.length) return null;
  const overall = (value) => mean(byGame(items, value));
  const areas = new Map(items.map((item) => [item, areaAmong(item.score, item.controls)]));
  const auc = overall((item) => areas.get(item));
  const draws = random(`${parameters.seed}:${purpose}:bootstrap`);
  const place = owners && new Map(owners.map((owner, index) => [owner, index]));
  const again = Array.from({ length: parameters.bootstrap }, () => {
    let area = (item) => areas.get(item);
    if (owners) {
      const counts = new Array(owners.length).fill(0);
      for (let draw = 0; draw < owners.length; draw++) counts[Math.floor(draws() * owners.length)]++;
      area = (item) => areaAmong(item.score, item.controls, item.owners.map((owner) => counts[place.get(owner)]));
    }
    const games = byGame(items, area);
    return mean(games.map(() => games[Math.floor(draws() * games.length)]));
  });
  const moved = new Map(items.map((item) => {
    const pool = [item.score, ...item.controls];
    return [item, pool.map((score, at) => areaAmong(score, pool.filter((_, index) => index !== at)))];
  }));
  const next = random(`${parameters.seed}:${purpose}:permutation`);
  const shuffled = Array.from({ length: parameters.permutations }, () => overall((item) => moved.get(item)[Math.floor(next() * moved.get(item).length)]));
  const groups = Object.entries(groupsOf([...new Set(items.map(({ run }) => run))]));
  return {
    auc, opposite_direction: auc <= 1 - VERDICT.auc, interval: percentileInterval(again, VERDICT.interval), p: permutationP(auc, shuffled),
    by_group: Object.fromEntries(groups.map(([group, members]) => [group, mean(byGame(items.filter(({ run }) => members.includes(run)), (item) => areas.get(item)))])),
  };
}

/** The items of the events that entered a comparison, by one signal. A line without a value of the signal is in none. */
const itemsOf = (games, events, comparison, signal) => games.flatMap((game) => (events(game) ?? []).filter((event) => !event[comparison].left_out).map((event) => {
  const controls = event[comparison].controls.filter((control) => scoreBy(control, signal) !== null);
  return { run: game.run, score: scoreBy(event, signal), controls: controls.map((control) => scoreBy(control, signal)), owners: controls.map(({ run }) => run) };
})).filter(({ score, controls }) => score !== null && controls.length);

/** The events of a game in T1 by the tokens of one class: those that hold one, against their controls that do. */
const byClass = (game, name, least) => game.a.events.filter(({ classes }) => classes[name]).map((event) => {
  const controls = event.T1.controls.filter(({ classes }) => classes[name]).map(({ classes }) => classes[name]);
  return { ...event.classes[name], T1: { left_out: controls.length < least ? "few_controls" : null, controls } };
});

/** The area of the events of all games against all their other lines of code, as a function of how often each game counts. */
export function pooledArea(games, signal) {
  const lines = games.flatMap(({ code }, game) => code.map((line) => ({ score: scoreBy(line, signal), event: line.event === true, game }))).filter(({ score }) => score !== null).sort((a, b) => a.score - b.score);
  return (counts) => {
    let [area, events, others] = [0, 0, 0];
    for (let from = 0, to = 0; from < lines.length; from = to) {
      let [own, rest] = [0, 0];
      for (; to < lines.length && lines[to].score === lines[from].score; to++) {
        if (lines[to].event) own += counts[lines[to].game];
        else rest += counts[lines[to].game];
      }
      area += own * (others + rest / 2);
      events += own;
      others += rest;
    }
    return events && others ? area / (events * others) : null;
  };
}

/** The chance that a draw of `taken` of `all` lines holds one of `own`. */
const chanceOf = (all, own, taken) => 1 - Array.from({ length: own }, (_, index) => Math.max(0, all - taken - index) / (all - index)).reduce((product, share) => product * share, 1);

/** The two looks on the games of `scoreGames`, with the figures beside them, the draws off the favourite, the top fifth and the pooled lines. */
export function judge({ games, passed }, parameters = FAULT_LINE, signals = SIGNALS) {
  const compare = (purpose, events, comparison) => {
    const sides = Object.fromEntries(signals.map((signal) => [signal, itemsOf(games, events, comparison, signal)]));
    const count = sides.entropy.length;
    return count ? { games: new Set(sides.entropy.map(({ run }) => run)).size, events: count, ...Object.fromEntries(signals.map((signal) => [signal, figuresOf(sides[signal], `${purpose}:${signal}`, parameters, comparison === "T2" ? passed : null)])) } : null;
  };
  const first = (game) => game.a.events;
  const mended = parameters.mended.map((number) => `run-${number}`);
  const looks = ["T1", "T2"].map((look) => {
    const own = compare(look, first, look);
    const leftOut = {};
    for (const { a } of games) {
      for (const [reason, count] of Object.entries(a.left_out)) leftOut[reason] = (leftOut[reason] ?? 0) + count;
      for (const event of a.events) if (event[look].left_out) leftOut[event[look].left_out] = (leftOut[event[look].left_out] ?? 0) + 1;
    }
    const beside = {
      ...Object.fromEntries(signals.filter((signal) => signal !== "entropy").map((signal) => [signal, own?.[signal] ?? null])),
      second: compare(`${look}:second`, (game) => game.b?.events, look), both: compare(`${look}:both`, (game) => game.both?.events, look),
      mended: compare(`${look}:mended`, (game) => (mended.includes(game.run) ? game.a.events : []), look),
    };
    if (look === "T1") {
      beside.any_length = compare("any_length", first, "any_length");
      beside.any_line = compare("any_line", first, "any_line");
      beside.tokens = figuresOf(itemsOf(games, first, "any_length", "tokens"), "tokens", parameters);
      beside.place = figuresOf(itemsOf(games, first, "T1", "place"), "place", parameters);
      beside.by_class = Object.fromEntries(CLASSES.map((name) => [name, compare(`class:${name}`, (game) => byClass(game, name, parameters.least_controls), "T1")]));
    } else beside.unmarked_lines = compare("unmarked", (game) => game.unmarked, "T2");
    // The word is that of the entropy alone.
    return { look, title: TITLES[look], verdict: own ? verdictOfLook(own.games, { entropy: own.entropy }, parameters.least_games) : TOO_FEW, games: own?.games ?? 0, events: own?.events ?? 0, signals: own ? { entropy: own.entropy } : {}, beside, left_out: leftOut };
  });
  const drawn = games.flatMap((game) => first(game).filter(({ T1 }) => !T1.left_out).map((event) => ({ run: game.run, event: Number(event.off_favourite), controls: mean(event.T1.controls.map((control) => Number(control.off_favourite))) })));
  const differences = byGame(drawn, ({ event, controls }) => event - controls);
  const next = random(`${parameters.seed}:draws:bootstrap`);
  const draws = drawn.length ? {
    games: differences.length, events: mean(byGame(drawn, ({ event }) => event)), controls: mean(byGame(drawn, ({ controls }) => controls)), difference: mean(differences),
    interval: percentileInterval(Array.from({ length: parameters.bootstrap }, () => mean(differences.map(() => differences[Math.floor(next() * differences.length)]))), VERDICT.interval),
  } : null;
  const withEvents = games.filter(({ code }) => code.some(({ event }) => event));
  const valueOf = (line, signal) => scoreBy(line, signal) ?? -Number.MAX_VALUE;
  const topFifth = Object.fromEntries(signals.map((signal) => {
    const taken = ({ code }) => Math.ceil(code.length / 5);
    return [signal, {
      games: withEvents.length,
      hits: withEvents.filter((game) => [...game.code].sort((a, b) => valueOf(b, signal) - valueOf(a, signal)).slice(0, taken(game)).some(({ event }) => event)).length,
      by_chance: withEvents.reduce((sum, game) => sum + chanceOf(game.code.length, game.code.filter(({ event }) => event).length, taken(game)), 0),
    }];
  }));
  const pooled = Object.fromEntries(signals.map((signal) => {
    const area = pooledArea(games, signal);
    const again = random(`${parameters.seed}:pooled:${signal}:bootstrap`);
    const drawnAgain = Array.from({ length: parameters.bootstrap }, () => {
      const counts = new Array(games.length).fill(0);
      for (let draw = 0; draw < games.length; draw++) counts[Math.floor(again() * games.length)]++;
      return area(counts);
    }).filter((value) => value !== null);
    const code = games.flatMap((game) => game.code);
    return [signal, { games: games.filter((game) => game.code.length).length, events: code.filter(({ event }) => event).length, lines: code.length, auc: area(games.map(() => 1)), interval: drawnAgain.length ? percentileInterval(drawnAgain, VERDICT.interval) : null }];
  }));
  return { looks, draws, top_fifth: topFifth, pooled };
}

/**
 * What can be read of few programs, and no look itself: for each signal the failed programs that have an event among the
 * fifth of their lines of code with the largest values, how many have an event there or elsewhere, and how many would
 * hold one there by chance, which is the figure of `top_fifth`; and for T1 the area of each program, with the mean over them only when there
 * are `least_games`.
 */
export function explore({ games }, { top_fifth: topFifth, looks: [T1] }, parameters = FAULT_LINE, signals = SIGNALS) {
  const withEvents = games.filter(({ code }) => code.some(({ event }) => event));
  const sides = Object.fromEntries(signals.map((signal) => [signal, itemsOf(games, (game) => game.a.events, "T1", signal)]));
  const entered = [...new Set(sides.entropy.map(({ run }) => run))];
  const enough = entered.length >= parameters.least_games;
  const areaOf = (signal, run) => mean(sides[signal].filter((item) => item.run === run).map((item) => areaAmong(item.score, item.controls)));
  return {
    failed: games.length, with_an_event: withEvents.length,
    top_fifth: Object.fromEntries(signals.map((signal) => [signal, { hits: topFifth[signal].hits, by_chance: topFifth[signal].by_chance }])),
    T1: {
      programs: entered.length, ...(enough ? {} : { reason: `fewer than ${parameters.least_games} programs` }),
      ...Object.fromEntries(signals.map((signal) => {
        const { auc = null, interval = null } = (enough && (T1.signals[signal] ?? T1.beside[signal])) || {};
        return [signal, { area: auc, interval }];
      })),
      by_program: entered.map((run) => ({ run, lines: sides.entropy.filter((item) => item.run === run).length, ...Object.fromEntries(signals.map((signal) => [signal, areaOf(signal, run)])) })),
    },
  };
}

/**
 * The explorations that the options ask for, null for none: the two looks by each way of scoring, a row for each line
 * that the first annotator's marks made an event, and where each program first generated the lines of its first write.
 */
export function exploreWays(batches, marks, parameters, options) {
  const ways = waysOf(options);
  if (!ways.length) return null;
  const { read, as } = exploredBy(writesOf, options);
  const results = Object.fromEntries(ways.map((way) => {
    const scores = scoreGames(batches, marks, parameters, as(way));
    const result = judge(scores, parameters, SCORES);
    const entered = scores.games.flatMap(({ run, a }) => a.events.filter(({ T1 }) => !T1.left_out).map(({ request, peak, T1 }) => ({ run, request, peak, controls: T1.controls })));
    return [way, { ...result, ...(options.explore ? { explore: explore(scores, result, parameters, SCORES) } : {}), peaks: peaksOf(entered) }];
  }));
  const rows = scoreGames(batches, marks, parameters, as("whole_write")).games.flatMap(({ run, a }) => a.events.map((event) => {
    const { line, written_at, request, text, kind, T1 } = event;
    return rowOf({ run, line, written_at, request, text, kind, left_out: T1.left_out }, event, T1.controls, ways);
  }));
  const programs = classedOf(batches).filter(({ name }) => ["failed", "passed"].includes(name)).map(({ run, name }) => ({ run: run.name, class: name, ...producedOf(read(run)) }));
  return { results, rows, ...(options["first-production"] ? { programs } : {}) };
}

const number = (value) => value.toFixed(3);
const figure = ({ auc, interval }) => `${number(auc)} [${interval.map(number).join(", ")}]`;

function printExplored(explored) {
  for (const [signal, { hits, by_chance: chance }] of Object.entries(explored.top_fifth)) console.log(`Explored, ${signal}: ${hits} of the ${explored.with_an_event} failed programs with an event line (${explored.failed} failed) have one in the fifth of their code lines with the largest values, ${chance.toFixed(1)} by chance`);
  for (const signal of SIGNALS) console.log(`Explored, T1 by ${signal}: ${explored.T1[signal].area === null ? explored.T1.reason : figure({ auc: explored.T1[signal].area, interval: explored.T1[signal].interval })}; ${explored.T1.by_program.map(({ run, [signal]: area }) => `${run} ${number(area)}`).join(", ")}`);
}

const USAGE = "[--task <code>] [--leave-out <file>] [--until <run number>] [--explore] [--first-production] [--with-lead] [--peaks] <output folder> (<marks folder> | --machine) <batch> <outcomes.jsonl> [<batch> <outcomes.jsonl> ...] [--parameter value ...]";
await runScript(import.meta.url, USAGE, 4, (...args) => {
  const { rest, options } = optionsOf(args, ["task", "leave-out", "until"], ["machine", "explore", ...EXPLORATIONS]);
  const { places: [folder, ...places], parameters } = parametersOf(rest, FAULT_LINE);
  const { task, batches, about, until } = batchesOf(options.machine ? places : places.slice(1), options);
  // The outcomes file, whose digest is written below, holds the machine's lines: there is no folder to freeze.
  const { marks, freeze } = options.machine ? { marks: machineMarks(batches), freeze: null } : readLineMarks(batches, places[0], until);
  const scores = scoreGames(batches, marks, parameters);
  const result = judge(scores, parameters);
  const explored = options.explore ? explore(scores, result, parameters) : null;
  const ways = exploreWays(batches, marks, parameters, options);
  const more = { ...taskAbout(task), ...about, ...(options.machine ? { marked_by: "machine_lines" } : {}) };
  writeJson(join(folder, "fault-line.json"), { ...more, ...result, ...(explored ? { explore: explored } : {}), ...(ways ? { explorations: { ...ways, rows: undefined, lines: ways.rows.map(({ like_lines: likeLines, ...row }) => ({ ...row, like_lines: likeLines.length })) } } : {}), marks: countsOf(marks), freeze, batches: batchesRead(batches), passed_games: scores.passed.length, thresholds: { ...VERDICT, events: parameters.least_games }, parameters });
  writeLines(join(folder, "fault-line.scores.jsonl"), scores.games);
  if (ways) writeLines(join(folder, "fault-line.explorations.jsonl"), ways.rows);
  for (const { look, verdict, games, events, signals, beside, left_out: leftOut } of result.looks) {
    console.log(`${look} ${verdict} (${events} lines in ${games} games): ${signals.entropy ? `entropy ${figure(signals.entropy)} p=${signals.entropy.p.toFixed(4)}, groups ${Object.values(signals.entropy.by_group).map(number).join(" ")}` : "nothing to compare"}`);
    const { by_class: classes = {}, ...others } = beside;
    for (const [name, one] of [...Object.entries(others), ...Object.entries(classes)]) {
      if (!one) continue;
      const figures = one.auc === undefined ? SIGNALS.map((signal) => `${signal} ${figure(one[signal])} p=${one[signal].p.toFixed(4)}`).join("; ") : `${figure(one)} p=${one.p.toFixed(4)}`;
      console.log(`${look} beside, ${name}${one.games ? ` (${one.events} lines in ${one.games} games)` : ""}: ${figures}`);
    }
    console.log(`${look} left out: ${Object.entries(leftOut).map(([reason, count]) => `${reason} ${count}`).join(", ")}`);
  }
  for (const [signal, { games, events, lines, auc, interval }] of Object.entries(result.pooled)) if (auc !== null) console.log(`All lines of code of ${games} games pooled, ${events} events of ${lines}: ${signal} ${figure({ auc, interval })}`);
  if (result.draws) console.log(`Lines with a token that was not the favourite: ${number(result.draws.events)} of the events, ${number(result.draws.controls)} of their T1 controls, difference ${number(result.draws.difference)} [${result.draws.interval.map(number).join(", ")}] over ${result.draws.games} games`);
  for (const [signal, { games, hits, by_chance: chance }] of Object.entries(result.top_fifth)) console.log(`The fifth of the code lines with the largest ${signal} holds an event in ${hits} of ${games} games, ${chance.toFixed(1)} by chance`);
  if (explored) printExplored(explored);
  for (const [way, { looks, top_fifth: topFifth, peaks }] of Object.entries(ways?.results ?? {})) {
    for (const { look, signals, beside, games, events } of looks) console.log(`Exploration ${way}, ${look} (${events} lines in ${games} games): ${SCORES.map((signal) => [signal, signals[signal] ?? beside[signal]]).map(([signal, one]) => `${signal} ${one ? `${figure(one)} p=${one.p.toFixed(4)}` : "-"}`).join("; ")}`);
    console.log(`Exploration ${way}, the fifth of the code lines: ${Object.entries(topFifth).map(([signal, { games, hits, by_chance: chance }]) => `${signal} ${hits} of ${games}, ${chance.toFixed(1)} by chance`).join("; ")}`);
    for (const [side, { lines, class: classes, word, rank }] of Object.entries(peaks)) console.log(`Exploration ${way}, peaks of ${lines} ${side.replace("_", " ")}: ${Object.entries({ ...classes, ...word, ...rank }).map(([name, count]) => `${name} ${count}`).join(", ")}`);
  }
});
