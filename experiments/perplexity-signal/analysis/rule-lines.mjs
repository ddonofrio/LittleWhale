// Where the model has to go against habit: is it less sure in the lines of a program that decide an invented rule of the
// task than in like lines of the same write? An annotator marked those lines in every program, whether it passes or not.
// A line is scored as T1 scores the line of a fault, and the unit is the program. The rules of a FizzBuzz are its places,
// touched by the changed clause of its prompt or not.

import { PLACES, rulesOf, touchedBy } from "../tasks/tasks.mjs";
import { writesOf } from "./code-lines.mjs";
import { FAULT_LINE, areaAmong, byGame, figuresOf, firstWritten, holding, likeLines, usable } from "./fault-line.mjs";
import { batchesOf, batchesRead, classedOf, readLineMarks } from "./line-marks.mjs";
import { optionsOf } from "./options.mjs";
import { parametersOf, runScript } from "./records.mjs";
import { mean } from "./stats.mjs";

const { like_length, least_controls, seed, bootstrap } = FAULT_LINE;
/** The parameters of T1, and how many programs a mean needs. */
export const RULE_LINES = { like_length, least_controls, least_programs: FAULT_LINE.least_games, seed, bootstrap };

const SIGNALS = ["entropy", "surprisal"];
const LEFT_OUT = ["in_no_whole_write", "no_code", "impossible_values", "few_controls"];

/**
 * Whether a program breaks a rule, by its outcome: true when the rule is among what failed, and null when nothing says,
 * since the check names no rule once a program without one failed, and decides nothing where it is undecided. Of the
 * places of a FizzBuzz, one that prints the usual output broke those its task changes, and another failure says nothing.
 */
export function breaks(name, { task, failed }, rule) {
  if (name === "passed") return false;
  if (PLACES.includes(rule)) return name === "failed" && failed.includes("habit") ? touchedBy(task).includes(rule) : null;
  if (name !== "failed" || failed.includes("base")) return null;
  return failed.includes(rule);
}

/** Every program with its rule lines: `{batch, run, name, touched, broken, rules, lines}`, `lines` by number, each scored where it was first written. */
export function scorePrograms(batches, rules, parameters = RULE_LINES) {
  return classedOf(batches).filter(({ run }) => rules.has(run.name)).map(({ batch, run, name, outcome }) => {
    const { lines: text, rules: marked } = rules.get(run.name);
    const writes = writesOf(run);
    const numbers = [...new Set(Object.values(marked).flat())].sort((a, b) => a - b);
    // The line of any rule is no control, whichever rule is looked at.
    const excluded = new Map(writes.map((write) => [write, new Set(numbers.map((number) => holding(write.lines, text[number - 1], number)?.number))]));
    const scored = (number) => {
      const found = firstWritten(writes, text[number - 1], number);
      const own = { number, text: text[number - 1] };
      if (!found) return { ...own, left_out: "in_no_whole_write" };
      const { write, line } = found;
      const place = { ...own, request: write.request, written_at: line.number };
      if (!line.code || !line.tokens) return { ...place, left_out: "no_code" };
      if (line.impossible) return { ...place, left_out: "impossible_values" };
      const controls = likeLines(line, write.lines.filter((other) => usable(other) && !excluded.get(write).has(other.number)), parameters).near;
      return { ...place, left_out: controls.length < parameters.least_controls ? "few_controls" : null, kind: line.kind, entropy: line.entropy, surprisal: line.surprisal, off_favourite: line.off_favourite, token: line.peak, controls };
    };
    return {
      batch, run: run.name, name, touched: touchedBy(run.task.code), rules: marked, lines: new Map(numbers.map((number) => [number, scored(number)])),
      broken: Object.fromEntries(Object.keys(marked).map((rule) => [rule, breaks(name, { ...outcome, task: run.task.code }, rule)])),
    };
  });
}

/** The lines of some rules of a program that have their controls, each once where two of the file were written as one. */
const eventsOf = ({ run, rules, lines }, wanted) => {
  const own = [...new Set(wanted.flatMap((rule) => rules[rule]))].map((number) => lines.get(number)).filter((line) => line.left_out === null);
  return [...new Map(own.map((line) => [`${line.request}:${line.written_at}`, { ...line, run }])).values()];
};

/** The figures of a group of programs over the lines of the `wanted` rules. */
function groupOf(programs, wanted, purpose, parameters) {
  const events = programs.flatMap((program) => eventsOf(program, wanted));
  const own = [...Map.groupBy(events, ({ run }) => run)];
  const items = (signal) => events.map((event) => ({ run: event.run, score: event[signal], controls: event.controls.map((control) => control[signal]) }));
  const enough = own.length >= parameters.least_programs;
  const pooled = (signal) => {
    if (!enough) return { area: null, interval: null };
    const { auc, interval } = figuresOf(items(signal), `rules:${purpose}:${signal}`, { ...parameters, permutations: 0 });
    return { area: auc, interval };
  };
  const areaOf = (signal) => (event) => areaAmong(event[signal], event.controls.map((control) => control[signal]));
  return {
    programs: own.length, lines: events.length, ...(enough ? {} : { reason: `fewer than ${parameters.least_programs} programs` }),
    ...Object.fromEntries(SIGNALS.map((signal) => [signal, pooled(signal)])),
    // The share of the lines that hold a draw off the favourite, each a mean over the programs.
    off_favourite: {
      rule_lines: mean(byGame(events, (event) => Number(event.off_favourite))),
      like_lines: mean(byGame(events, ({ controls }) => mean(controls.map((control) => Number(control.off_favourite))))),
    },
    by_program: own.map(([run, lines]) => ({ run, lines: lines.length, ...Object.fromEntries(SIGNALS.map((signal) => [signal, mean(lines.map(areaOf(signal)))])) })),
  };
}

/** A row for each program and place: the largest values over the place's lines that have them, like lines or not. */
const placesOf = (programs) => programs.flatMap(({ run, name, touched, broken, rules, lines }) => PLACES.map((place) => {
  const valued = rules[place].map((number) => lines.get(number)).filter(({ entropy }) => entropy !== undefined);
  const largest = (signal) => (valued.length ? Math.max(...valued.map((line) => line[signal])) : null);
  return {
    run, outcome: name, place, touched: touched.includes(place), broken: broken[place], lines: rules[place].length, lines_with_values: valued.length,
    entropy: largest("entropy"), surprisal: largest("surprisal"), off_favourite: valued.length ? valued.some((line) => line.off_favourite) : null,
  };
}));

/** The groups of programs, each rule alone, a row for each rule line, and for a FizzBuzz one for each place. */
export function judgeRules(programs, codes, parameters = RULE_LINES) {
  const of = (own, wanted, purpose) => groupOf(own, wanted, purpose, parameters);
  const named = (name) => programs.filter((program) => program.name === name);
  const rows = programs.flatMap(({ run, rules, broken, lines }) => codes.flatMap((rule) => rules[rule].map((number) => {
    const { text, left_out: leftOut, request = null, entropy = null, surprisal = null, controls, token } = lines.get(number);
    const { text: drawn = null, rank = null, favourite = null } = token ?? {};
    return { run, rule, broken: broken[rule], line: number, text, request, entropy, surprisal, like_lines: controls?.length ?? null, left_out: leftOut, drawn, rank, favourite };
  })));
  const marked = programs.flatMap(({ lines }) => [...lines.values()]);
  return {
    programs: programs.length, rule_lines: marked.length, left_out: Object.fromEntries(LEFT_OUT.map((reason) => [reason, marked.filter((line) => line.left_out === reason).length])),
    all: of(programs, codes, "all"), passed: of(named("passed"), codes, "passed"), failed: of(named("failed"), codes, "failed"),
    rules: Object.fromEntries(codes.map((rule) => {
      const side = (broken) => programs.filter((program) => program.broken[rule] === broken);
      return [rule, { all: of(programs, [rule], rule), broken: of(side(true), [rule], `${rule}:broken`), followed: of(side(false), [rule], `${rule}:followed`), not_known: side(null).length }];
    })),
    lines: rows,
    ...(codes === PLACES ? { places: placesOf(programs) } : {}),
  };
}

await runScript(import.meta.url, "[--task <code>] [--leave-out <file>] <batch> <outcomes.jsonl> [<batch> <outcomes.jsonl> ...] --marks <folder> [--parameter value ...]", 4, (...args) => {
  const { rest, options: { marks: folder, task: code = "zib", ...options } } = optionsOf(args, ["task", "leave-out", "marks"]);
  const { places, parameters } = parametersOf(rest, RULE_LINES);
  const codes = rulesOf(code);
  if (!codes.length) throw new Error(`The task ${code} has no rules to mark`);
  if (!folder) throw new Error("Give the marks with --marks <folder>");
  const { batches, about } = batchesOf(places, { ...options, task: code });
  const { rules, freeze } = readLineMarks(batches, folder);
  console.log(JSON.stringify({ task: code, ...about, batches: batchesRead(batches), freeze, parameters, ...judgeRules(scorePrograms(batches, rules, parameters), codes, parameters) }, null, 2));
});
