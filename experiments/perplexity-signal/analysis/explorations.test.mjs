// The explorations beside the looks at lines, on values worked out by hand: where a line was first generated, the white
// space before it, and the token of its largest entropy; and the limit on the runs that are read.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { taskOf } from "../tasks/tasks.mjs";
import { writesOf } from "./code-lines.mjs";
import { exploredBy, peaksOf, producedOf, waysOf } from "./explorations.mjs";
import { batchesOf, freezeLines } from "./line-marks.mjs";
import { openRun, readJson, readLines, write, writeJson, writeLines } from "./records.mjs";
import { fileOf, writeProgram } from "./testing/programs.mjs";

const folder = mkdtempSync(join(tmpdir(), "explorations-"));
after(() => rmSync(folder, { recursive: true, force: true }));
const place = (...names) => join(folder, ...names);
const close = (value, expected) => assert.ok(Math.abs(value - expected) < 1e-9, `${value}, not ${expected}`);
const ALL = { "first-production": true, "with-lead": true, peaks: true };

/** The lines of a run's writes by the ways of scoring. */
function explored(batch, number, code, options = ALL) {
  const { read, as } = exploredBy(writesOf, options);
  const run = openRun(place(batch, `run-${number}`), taskOf(code));
  return { writes: read(run), as: (way) => as(way)(run) };
}

const FILE = [
  [["total_speed", 0.1], " = 5"],
  [["angle_of_ball", 0.2], " = 7"],
  [["left_paddle", 0.3], " = 9  # kept"],
  [["x", 0.4], " = 1"],
  [["left_paddle", 0.6], " = 9"],
  [["  "], ["never_before", 0.5], " = 3"],
];

test("a line is scored where the run first generated it: in an earlier request, in the reasoning, or in the whole write", () => {
  writeProgram(place("first"), 1, "zib", [null, FILE], { more: [
    { line: { agent: "lead" }, thinking: [["So:"], [["  "], ["angle_of_ball", 2], "  = 7", " # fast"], ["x", " = 1"]], text: [[["angle_of_ball", 9], " = 7"]] },
    { thinking: [[["total_speed", 3, 2, "speed"], " = 5"], [["never_before", 4], " = 3;"], ["the angle_of_ball", " = 7"]] },
  ] });
  const { writes, as } = explored("first", 1, "zib");
  assert.deepEqual(writes[0].lines.map(({ first_production: first }) => [first.where, first.searched, first.request, first.agent, first.phase]), [
    ["earlier", true, 2, "builder", "thinking"],
    ["earlier", true, 1, "lead", "thinking"],
    ["whole_write", true, 2, "builder", "tool_call"],
    // Shorter than twelve characters, though the reasoning holds it.
    ["whole_write", false, 2, "builder", "tool_call"],
    ["same_write", true, 2, "builder", "tool_call"],
    ["whole_write", true, 2, "builder", "tool_call"],
  ]);
  const entropies = (way) => as(way)[0].lines.map(({ entropy }) => entropy);
  assert.deepEqual(entropies("whole_write"), [0.1, 0.2, 0.3, 0.4, 0.6, 0.5]);
  assert.deepEqual(entropies("first_production"), [3, 2, 0.3, 0.4, 0.3, 0.5]);
  const [line] = as("first_production")[0].lines;
  assert.deepEqual([line.surprisal, line.off_favourite, line.peak.favourite, line.number, line.tokens], [6, true, "speed", 1, 2]);
  assert.deepEqual(producedOf(writes), { request: 2, lines: 5, earlier: 2, by_phase: { thinking: 2, text: 0, tool_call: 0 }, same_write: 1 });
});

test("the way of today gives the values of today, and every way the lines of today", () => {
  writeProgram(place("same"), 1, "zib", [FILE, FILE.toReversed()]);
  const today = writesOf(openRun(place("same", "run-1"), taskOf("zib")));
  const { as, writes } = explored("same", 1, "zib");
  const values = ({ number, like, tokens, entropy, surprisal, off_favourite, impossible }) => ({ number, like, tokens, entropy, surprisal, off_favourite, impossible });
  assert.deepEqual(as("whole_write").map(({ lines }) => lines.map(values)), today.map(({ lines }) => lines.map(values)));
  assert.deepEqual(as("with_lead").map(({ lines }) => lines.map(({ tokens }) => tokens)), today.map(({ lines }) => lines.map(({ tokens }) => tokens)));
  assert.deepEqual(writes[1].lines.map(({ first_production: { where, request } }) => [where, request]), [["earlier", 1], ["earlier", 1], ["whole_write", 2], ["earlier", 1], ["earlier", 1], ["earlier", 1]]);
  assert.equal(explored("same", 1, "zib", { peaks: true }).writes[0].lines[0].first_production, undefined);
});

test("the white space that stands before a line counts with its lead, and no other white space does", () => {
  const lines = [
    [["if", 1], [" ", 8], ["ready", 0.5], ":"],
    [["    ", 5, 2, "  "], ["go", 0.2], "()"],
    [["  ", 3]],
    [["    ", 2], ["stop", 0.3], "()"],
    ["last_one", "()"],
  ];
  writeProgram(place("lead"), 1, "zib", [lines], { more: [{ thinking: [["Then"], [["      ", 6], ["last_one", 0.7], "()"]] }] });
  const { as } = explored("lead", 1, "zib");
  const entropies = (way) => as(way)[0].lines.map(({ entropy }) => entropy);
  assert.deepEqual(entropies("whole_write").map((value) => Math.max(value, 0)), [1, 0.2, 0, 0.3, 0.01]);
  // The blank line between two lines stands before the second.
  assert.deepEqual(entropies("with_lead").map((value) => Math.max(value, 0)), [1, 5, 0, 3, 0.01]);
  const { peak, off_favourite: off } = as("with_lead")[0].lines[1];
  assert.deepEqual([peak.text, peak.class, peak.word, peak.rank, peak.favourite, off], ["    ", "other", null, 2, "  ", true]);
  // `last_one()` has ten characters, so it is not searched for.
  assert.equal(as("first_production_with_lead")[0].lines[4].entropy, 0.01);
});

test("the token of the peak has its class, its place in a word, its margin and its ratio", () => {
  const peaks = (...lines) => {
    writeProgram(place("peaks"), 1, "zib", [lines]);
    return explored("peaks", 1, "zib").as("whole_write")[0].lines;
  };
  const lines = peaks([["sp", 1], ["eed", 2, 2, "eeds"], " = 1"], [["speed", 1], [" =", 2]], [["if", 2], " a:"], ["x = ", ["12", 2]], ["x = \"", ["word", 3], "\""], ["x", ["_y", 2], "()"], ["ñ", ["a", 2], " = 1"]);
  assert.deepEqual(lines.map(({ peak }) => [peak.text, peak.class, peak.word]), [["eed", "names", "continues"], [" =", "punctuation", "begins"], ["if", "keywords", "begins"], ["12", "numbers", "begins"], ["word", "string", "begins"], ["_y", "names", "continues"], ["a", "names", "continues"]]);
  // The favourite has four fifths, and the drawn token, which comes next, e to the minus four.
  const [{ margin, ratio, peak }] = lines;
  close(peak.ratio, Math.log(0.8) + 4);
  close(peak.margin, Math.log(0.8) + 4);
  assert.deepEqual([peak.rank, peak.favourite, ratio], [2, "eeds", peak.ratio]);
  close(margin, peak.margin);
  // One alternative alone has no margin.
  assert.deepEqual([lines[1].margin, lines[1].ratio, lines[1].peak.margin, lines[1].peak.ratio], [null, 0, null, 0]);
  const event = { run: "run-1", request: 1, peak, controls: lines.slice(1, 3) };
  const { events, like_lines: like } = peaksOf([event, { ...event, peak: lines[1].peak }]);
  assert.deepEqual([events.lines, events.class.names, events.word, events.rank], [2, 1, { begins: 1, continues: 1, none: 0 }, { favourite: 1, another: 1 }]);
  // A like line of two events counts once.
  assert.deepEqual([like.lines, like.class.punctuation, like.class.keywords], [2, 1, 1]);
});

test("a line of Pong in the reasoning is read as code of a script", () => {
  const game = [["<script>"], ["const ", ["speed", 0.1], " = 'fast';"], ["</script>"]];
  writeProgram(place("pong"), 1, "pong", [game], { more: [{ thinking: [["It's this:"], [["const", 1], " speed = '", ["fast", 2], "';"]] }] });
  const [, line] = explored("pong", 1, "pong").as("first_production")[0].lines;
  assert.deepEqual([line.entropy, line.peak.class, line.first_production.phase, line.classes.keywords.entropy], [2, "string", "thinking", 1]);
});

test("the options name the ways of scoring", () => {
  assert.deepEqual([waysOf({}), waysOf({ peaks: true }), waysOf({ "with-lead": true }), waysOf(ALL)], [[], ["whole_write"], ["with_lead"], ["whole_write", "first_production", "with_lead", "first_production_with_lead"]]);
});

/** A batch of programs of five like lines, of which the second is marked and was first generated, in doubt, in the reasoning. */
function marked(name, code, count, answer) {
  const { file } = taskOf(code);
  const lines = Array.from({ length: 6 }, (_, at) => [[" ".repeat(4), at === 1 ? 4 : 0.02], [`variable_${at}`, 0.1 + at / 10], ` = ${at}`]);
  const passes = (number) => number % 2 === 0;
  for (let number = 1; number <= count; number++) {
    writeProgram(place(name), number, code, [lines], { more: [{ thinking: [[["variable_1", 3], " = 1"]] }] });
    write(place(`${name}.marks`, `run-${number}.py`), fileOf(lines));
    if (!passes(number)) writeJson(place(`${name}.marks`, `run-${number}.a.json`), { run: `run-${number}`, defects: [{ lines: [2], sure: true }], note: "" });
    if (answer) writeJson(place(`${name}.marks`, `run-${number}.rules.json`), { run: `run-${number}`, rules: answer });
    else if (passes(number)) rmSync(place(`${name}.marks`, `run-${number}.py`));
  }
  writeLines(place(`${name}.jsonl`), Array.from({ length: count }, (_, at) => ({ run: `run-${at + 1}`, file: true, passes: passes(at + 1) ? "yes" : "no", failed: [] })));
  freezeLines(batchesOf([place(name), place(`${name}.jsonl`)], { task: code }).batches, place(`${name}.marks`));
  return [place(name), place(`${name}.jsonl`)];
}
const start = (script, ...args) => {
  const { status, stdout, stderr } = spawnSync(process.execPath, [join(import.meta.dirname, script), ...args, "--bootstrap", "50"], { encoding: "utf8" });
  assert.equal(status, 0, stderr);
  return stdout;
};
const FLAGS = ["--first-production", "--with-lead", "--peaks"];

test("fault-line.mjs writes the explorations beside what it writes without them, and reads no run above the limit", () => {
  const pair = marked("faults", "hello-python", 6);
  const run = (out, ...more) => start("fault-line.mjs", "--task", "hello-python", "--explore", ...more, place(out), place("faults.marks"), ...pair, "--permutations", "50");
  const plain = run("plain");
  assert.ok(run("all", ...FLAGS).startsWith(plain));
  const [before, { explorations, ...rest }] = ["plain", "all"].map((out) => readJson(place(out, "fault-line.json")));
  assert.deepEqual(rest, before);
  assert.equal(readFileSync(place("all", "fault-line.scores.jsonl"), "utf8"), readFileSync(place("plain", "fault-line.scores.jsonl"), "utf8"));
  const { results, lines, programs } = explorations;
  assert.deepEqual(Object.keys(results), ["whole_write", "first_production", "with_lead", "first_production_with_lead"]);
  // By the whole write the line has the least of the entropies but one; where it was first generated, and with its lead, the largest.
  const areas = Object.values(results).map(({ explore }) => explore.T1.by_program.map(({ entropy }) => entropy));
  assert.deepEqual(areas, [[0.2, 0.2, 0.2], [1, 1, 1], [1, 1, 1], [1, 1, 1]]);
  for (const key of Object.keys(before.looks[0])) assert.ok(key in results.first_production.looks[0], key);
  assert.deepEqual(Object.keys(results.whole_write.top_fifth), ["entropy", "surprisal", "margin", "ratio"]);
  assert.deepEqual(results.with_lead.peaks.events.class.other, 3);
  assert.deepEqual([lines.length, lines[0].run, lines[0].line, lines[0].first_production.phase, lines[0].values.whole_write.entropy, lines[0].values.first_production.entropy, lines[0].like_lines], [3, "run-1", 2, "thinking", 0.2, 3, 5]);
  assert.deepEqual(programs.map(({ run: name, class: side, lines: all, earlier }) => [name, side, all, earlier]).slice(0, 2), [["run-1", "failed", 6, 1], ["run-2", "passed", 6, 1]]);
  const rows = readLines(place("all", "fault-line.explorations.jsonl"));
  assert.deepEqual([rows.length, rows[0].like_lines.length, rows[0].like_lines[0].values.with_lead.peak.text], [3, 5, "variable_0"]);

  // What is above the limit cannot be read: neither its recording, nor its marks.
  for (const file of [place("faults", "run-5", "requests.jsonl"), place("faults", "run-6", "requests.jsonl"), place("faults.marks", "run-5.a.json")]) writeFileSync(file, "{");
  writeFileSync(place("faults.marks", "run-7.a.json"), "{");
  const limited = JSON.parse((run("limited", "--until", "4"), readFileSync(place("limited", "fault-line.json"), "utf8")));
  assert.deepEqual([limited.until, limited.marks.games, limited.batches[0].runs, limited.freeze.files.length], [4, 2, 4, 4]);
  const { status, stderr } = spawnSync(process.execPath, [join(import.meta.dirname, "fault-line.mjs"), "--task", "hello-python", "--until", "x", place("no"), place("faults.marks"), ...pair], { encoding: "utf8" });
  assert.deepEqual([status, stderr], [1, "--until needs the number of a run, not x\n"]);
});

test("rule-lines.mjs prints the explorations beside what it prints without them, and reads no run above the limit", () => {
  const rules = { count: [1], both: [], first: [2], second: [], number: [6] };
  const pair = marked("rules", "fizzbuzz-seven-python", 6, rules);
  const run = (...more) => JSON.parse(start("rule-lines.mjs", "--task", "fizzbuzz-seven-python", ...more, ...pair, "--marks", place("rules.marks")));
  const { explorations: { results, lines, programs }, ...rest } = run(...FLAGS);
  assert.deepEqual(rest, run());
  const areas = Object.values(results).map(({ rules: { first } }) => first.all.by_program[0].entropy);
  assert.deepEqual(areas, [0, 1, 1, 1]);
  assert.deepEqual([results.first_production.places[2].entropy, results.first_production.places[2].ratio], [3, 0]);
  assert.deepEqual([lines.length, programs.length, lines[1].rules, lines[1].first_production.where, lines[1].like_lines.length], [18, 6, ["first"], "earlier", 3]);
  writeFileSync(place("rules", "run-5", "requests.jsonl"), "{");
  writeFileSync(place("rules.marks", "run-5.rules.json"), "{");
  const limited = run("--until", "4");
  assert.deepEqual([limited.until, limited.programs, limited.rule_lines], [4, 4, 12]);
});
