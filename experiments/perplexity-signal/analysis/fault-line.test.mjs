// The looks at the line of the fault: the lines and their kinds, the likeness of two lines, the marks and their freeze,
// on values worked out by hand, and the two looks on small run folders with an effect, with none, and with too few games.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { bestLike, kindOf, likeness, linesOfText, writesOf } from "./code-lines.mjs";
import { FAULT_LINE, areaAmong, judge, pooledArea, scoreGames } from "./fault-line.mjs";
import { freezeLines, readLineMarks } from "./line-marks.mjs";
import { NOISE, TOO_FEW, VISIBLE } from "./looks.mjs";
import { openBatch, openRun, readJson, readLines, requestFolder, write, writeJson, writeLines } from "./records.mjs";
import { random } from "./stats.mjs";
import { readOutcomes } from "./whole-runs.mjs";

const folder = mkdtempSync(join(tmpdir(), "fault-line-"));
after(() => rmSync(folder, { recursive: true, force: true }));
const quick = { ...FAULT_LINE, permutations: 400, bootstrap: 400 };
const close = (value, expected) => assert.ok(Math.abs(value - expected) < 1e-9, `${value}, not ${expected}`);

/**
 * Writes a run. Each write is `{lines, path, whole}`, a line `[text, entropy, rank]` of three tokens: its first word, which
 * has the entropy, the rest, and the line feed; `pathLast` gives the path after the content. `file` is the file as the run left it, or that of the last write.
 */
function writeRun(batch, number, writes, file = writes.at(-1).lines.map(([text]) => text).join("\n")) {
  const run = join(folder, batch, `run-${number}`);
  writeLines(join(run, "requests.jsonl"), writes.map((_, at) => ({ n: at + 1, path: "/v1/chat/completions", agent: "builder", extends: null, tools: ["write"] })));
  writes.forEach(({ lines, path = "/work/pong.html", whole = true, pathLast = false }, at) => {
    const request = join(run, "requests", requestFolder(at + 1));
    const content = lines.map(([text]) => text).join("\n");
    writeJson(join(request, "request.json"), { messages: [{ role: "user", content: "x" }] });
    write(join(request, "response.sse"), `data: ${JSON.stringify({ choices: [{ delta: { tool_calls: [{ index: 0, function: { name: whole ? "write" : "edit", arguments: JSON.stringify(whole ? { file_path: path, content } : { file_path: path, old_string: "a", new_string: content }) } }] } }] })}\n\ndata: [DONE]\n\n`);
    const tokens = [];
    const add = (text, entropy = 0.01, rank = 1) => {
      // The tokens that the model liked better share four fifths of the probability.
      const top = [...Array.from({ length: rank - 1 }, (_, index) => ({ id: 8 + index, logprob: Math.log(0.8 / (rank - 1)) })), { id: 7, logprob: -2 * entropy }];
      if (text) tokens.push({ i: tokens.length, id: 7, bytes: [...Buffer.from(text)], logprob: -2 * entropy, entropy, margin: rank > 1 ? top[0].logprob - top[1].logprob : 1, rank, phase: "tool_call", top });
    };
    const where = `<parameter=file_path>\n${path}\n</parameter>\n`;
    add(`<tool_call>\n<function=${whole ? "write" : "edit"}>\n${pathLast ? "" : where}<parameter=${whole ? "content" : "new_string"}>\n`, 9);
    lines.forEach(([text, entropy, rank], index) => {
      const [, first, rest] = /^(\s*\S*)([\s\S]*)$/.exec(text);
      add(first, entropy, rank);
      add(rest);
      if (index < lines.length - 1) add("\n", 8);
    });
    add(`\n</parameter>\n${pathLast ? where : ""}</function>\n</tool_call>`, 9);
    writeLines(join(request, "generated.jsonl"), tokens);
  });
  write(join(run, "environment", "pong.html"), file);
}
const game = (...lines) => [["<script>", 7], ...lines, ["</script>", 7]];
const marked = (run, ...defects) => ({ run, defects: defects.map(([lines, more = {}]) => ({ lines, items: ["loads"], missing: false, sure: true, why: "x", ...more })), note: "" });

test("a line has the kind that its text gives it, and is code inside a script alone", () => {
  const kinds = { "document.addEventListener('keydown', f);": "listener", "let x = 1;": "declaration", "function draw() {": "function", "if (x) y();": "control", "} else {": "control", "x = 1;": "assignment", "x++;": "assignment", "draw(x);": "call", "x === y;": "other", "letter(x);": "call" };
  assert.deepEqual(Object.keys(kinds).map(kindOf), Object.values(kinds));
  const lines = linesOfText("<p>\nlet a = 1;\n<script>\n  let b = 1;\n  // let c = 1;\n  }\n  <b>\n\n</script>\nlet d = 1;");
  assert.deepEqual(lines.filter(({ code }) => code).map(({ number, text }) => [number, text]), [[4, "let b = 1;"]]);
});

test("the likeness is twice the matched characters over those of both lines", () => {
  close(likeness("abcd", "bcde"), 0.75);
  // "ab" is the longest common run; to its right "d" is matched, and nothing to its left.
  close(likeness("xabcd", "abyd"), 6 / 9);
  assert.deepEqual([likeness("", ""), likeness("a", "b"), likeness("same", "same")], [1, 0, 1]);
  // A character outside the basic plane is one character.
  close(likeness("🎉a", "💻a"), 0.5);
  // The first of the most alike lines, and none below the floor.
  const lines = ["foo(1);", "bar = 2;", "bar = 3;"].map((text) => ({ like: text }));
  assert.equal(bestLike("bar = 9;", lines, 0.6), lines[1]);
  assert.equal(bestLike("qqqqqqqq", lines, 0.6), null);
});

test("a line is scored by its visible tokens, without the comment at its end", () => {
  writeRun("lines", 1, [{ lines: game(["  let a = 1;", 2, 3], ["let b = 1; // why", 1]) }, { lines: game(["let c = 1;", 5]), path: "/work/other.html" }, { lines: [["let d = 1;", 5]], whole: false }]);
  const writes = writesOf(openRun(join(folder, "lines", "run-1")));
  assert.deepEqual(writes.map(({ request }) => request), [1]);
  const [, a, b] = writes[0].lines;
  assert.deepEqual([a.number, a.text, a.tokens, a.entropy, a.surprisal, a.off_favourite], [2, "let a = 1;", 2, 2, 4, true]);
  // The token that completes the comment mark is the rest of the line here, and is dropped.
  assert.deepEqual([b.tokens, b.entropy, b.off_favourite, b.kind], [1, 1, false, "declaration"]);
});

test("a closing mark inside the file does not end the write, and a parameter after the content is none of it", () => {
  const lines = [["<style>", 1], ["</parameter>", 1], ["a {}</parameter>", 1], ...game(["let a = 1;", 2])];
  writeRun("inside", 1, [{ lines }, { lines, pathLast: true }]);
  const writes = writesOf(openRun(join(folder, "inside", "run-1")));
  assert.deepEqual(writes.map((one) => one.lines.map(({ text }) => text)), [lines, lines].map((own) => own.map(([text]) => text)));
  assert.deepEqual(writes.map((one) => one.lines[4].entropy), [2, 2]);
});

test("a line has the largest values of each class of its tokens", () => {
  writeRun("classes", 1, [{ lines: [["<script>", 1], ["let speed", 2], ["return 7", 3], ["x", 4]] }]);
  const [{ lines: [, a, b, c] }] = writesOf(openRun(join(folder, "classes", "run-1")));
  assert.deepEqual(a.classes, { names: { entropy: 0.01, surprisal: 0.02 }, keywords: { entropy: 2, surprisal: 4 } });
  assert.deepEqual(b.classes, { numbers: { entropy: 0.01, surprisal: 0.02 }, keywords: { entropy: 3, surprisal: 6 } });
  assert.deepEqual([c.classes, a.place, c.place], [{ names: { entropy: 4, surprisal: 8 } }, 0.5, 1]);
});

test("the pooled area sets the events of all games against all other lines, and a game drawn twice counts twice", () => {
  const games = [{ code: [{ entropy: 3, event: true }, { entropy: 1 }, { entropy: 3 }] }, { code: [{ entropy: 5 }, { entropy: 2 }] }];
  // Against 1, 3, 5 and 2: two below and one tie.
  close(pooledArea(games, "entropy")([1, 1]), 2.5 / 4);
  close(pooledArea(games, "entropy")([1, 2]), (1.5 + 2) / 6);
  assert.equal(pooledArea(games, "entropy")([0, 2]), null);
});

test("the area of a score among others counts a tie as one half, and weights its controls", () => {
  close(areaAmong(2, [1, 2, 3, 0]), 2.5 / 4);
  close(areaAmong(2, [1, 2, 3], [2, 0, 1]), 2 / 3);
  assert.equal(areaAmong(2, [1], [0]), null);
});

const FAIL = { loads: "no" };
const PASS = { loads: "yes" };
function open(batch, outcomes) {
  const runs = openBatch(join(folder, batch));
  writeLines(join(folder, `${batch}.jsonl`), outcomes);
  return { batch, runs, outcomes: readOutcomes(join(folder, `${batch}.jsonl`), runs) };
}
/** Writes the marks of a batch `{run: {html, a, b}}` and freezes them. */
function mark(name, batches, marks) {
  const place = join(folder, name);
  for (const [run, { html, a, b }] of Object.entries(marks)) {
    write(join(place, `${run}.html`), html);
    writeJson(join(place, `${run}.a.json`), a);
    if (b) writeJson(join(place, `${run}.b.json`), b);
  }
  return [place, freezeLines(batches, place)];
}

const filler = (value) => Array.from({ length: 4 }, (_, at) => [`let v${at} = ${at};`, value + at]);
test("an event is scored in the first whole write that holds its line, against the unmarked lines of that write", () => {
  const first = game(...filler(1), ["let speed = 9;", 2.5, 2], ["draw(speed);", 1], ["let speed = 9;", 9]);
  // The last write copies the file with no doubt, and an edit brings one more line.
  const copy = game(...filler(0), ["let speed = 9;", 0], ["draw(speed);", 0], ["let speed = 9;", 0], ["let late = 1;", 0]);
  const html = copy.map(([text]) => text).join("\n");
  writeRun("first", 1, [{ lines: first }, { lines: copy.slice(0, -2).concat([["</script>", 0]]) }], html);
  const batches = [open("first", [{ run: 1, file: true, ...FAIL }])];
  // Lines 6 (an event), 7 (a call with no control of its kind), 9 (in no whole write), 2 (not sure), 3 (missing), and 1 (no code).
  const a = marked("run-1", [[6]], [[7]], [[9]], [[2], { sure: false }], [[3], { missing: true }], [[1]]);
  const [place, counts] = mark("first.marks", batches, { "run-1": { html, a, b: marked("run-1", [[6]], [[5]]) } });
  assert.deepEqual(counts, { games: 1, a: { lines: 6, sure: 4, missing: 1, games_without_a_sure_line: 0 }, b: { lines: 2, sure: 2, missing: 0, games_without_a_sure_line: 0 }, both: { lines: 1, games_with_a_shared_line: 1, games_with_the_same_lines: 0 } });
  const { games } = scoreGames(batches, readLineMarks(batches, place).marks, quick);
  const event = games[0].a.events.find(({ line }) => line === 6);
  // The controls are the declarations that nobody marked: 4 and the second "let speed", of entropies 3 and 9.
  assert.deepEqual([event.line, event.request, event.entropy, event.off_favourite], [6, 1, 2.5, true]);
  assert.equal(event.T1.left_out, "few_controls");
  assert.deepEqual(games[0].a.left_out, { missing: 1, not_sure: 1, in_no_whole_write: 1, no_code: 1, impossible_values: 0 });
  assert.equal(event.T1.controls.length, 2);
});

test("marks that are not whole, or changed after the freeze, are refused", () => {
  writeRun("bad", 1, [{ lines: game(["let a = 1;", 1]) }]);
  writeRun("bad", 2, [{ lines: game(["let a = 1;", 1]) }]);
  const batches = [open("bad", [{ run: 1, file: true, ...FAIL }, { run: 2, file: true, ...PASS }])];
  const html = "<script>\nlet a = 1;\n</script>";
  assert.throws(() => mark("bad.line", batches, { "run-1": { html, a: marked("run-1", [[4]]) } }), /line 4/);
  assert.throws(() => mark("bad.run", batches, { "run-1": { html, a: marked("run-2", [[2]]) } }), /run-2/);
  assert.throws(() => mark("bad.stray", batches, { "run-1": { html, a: marked("run-1") }, "run-2": { html, a: marked("run-2") } }), /run-2/);
  assert.throws(() => mark("bad.none", batches, {}), /run-1/);
  const [place] = mark("bad.late", batches, { "run-1": { html, a: marked("run-1", [[2]]) } });
  assert.throws(() => freezeLines(batches, place), /already frozen/);
  writeFileSync(join(place, "run-1.a.json"), JSON.stringify(marked("run-1")));
  assert.throws(() => readLineMarks(batches, place), /changed after the freeze: run-1.a.json/);
});

/** A batch of `failed` and `passed` games of 20 declarations; the fault line has the entropy that `fault(next)` gives. */
function writeGames(name, failed, passed, fault) {
  const next = random(name);
  const outcomes = [];
  const marks = {};
  for (let number = 1; number <= failed + passed; number++) {
    const fails = number % Math.round((failed + passed) / failed) === 0 && Object.keys(marks).length < failed;
    const lines = game(...Array.from({ length: 20 }, (_, at) => [`let value${String.fromCharCode(97 + at).repeat(6)} = ${at};`, next()]));
    if (fails) lines[5][1] = fault(next);
    writeRun(name, number, [{ lines }]);
    outcomes.push({ run: number, file: true, ...(fails ? FAIL : PASS) });
    const run = `run-${number}`;
    if (fails) marks[run] = { html: lines.map(([text]) => text).join("\n"), a: marked(run, [[6]]), b: marked(run, [[6]], [[9]]) };
  }
  const batches = [open(name, outcomes)];
  const [place] = mark(`${name}.marks`, batches, marks);
  return { batches, place, result: judge(scoreGames(batches, readLineMarks(batches, place).marks, quick), quick) };
}

test("a doubt at the fault line is visible in both looks, none is noise, and few games are not enough", () => {
  const seen = writeGames("seen", 24, 24, (next) => 0.8 + 0.2 * next());
  const words = ({ result }) => result.looks.map(({ look, verdict }) => [look, verdict]);
  assert.deepEqual(words(seen), [["T1", VISIBLE], ["T2", VISIBLE]], JSON.stringify(seen.result.looks, null, 1));
  const [T1, T2] = seen.result.looks;
  assert.deepEqual([T1.games, T1.events, T1.beside.second.games, T1.beside.both.games], [24, 24, 24, 24]);
  assert.ok(T1.signals.entropy.auc > 0.8 && T1.beside.any_length.entropy.auc > 0.8 && T1.beside.any_line.entropy.auc > 0.8);
  close(T1.beside.tokens.auc, 0.5);
  // The fault is in the fifth of twenty lines, so four lines have a smaller place; a later line is marked too,
  // which leaves eighteen controls.
  close(T1.beside.place.auc, 4 / 18);
  // The entropy is at the keyword of each line, and every other token of a line is as sure as any.
  const { names, numbers, keywords, punctuation } = T1.beside.by_class;
  assert.deepEqual([keywords.games, keywords.events, keywords.entropy.auc], [24, 24, T1.signals.entropy.auc]);
  assert.deepEqual([names.entropy.auc, numbers, punctuation], [0.5, null, null]);
  const { entropy: pooled } = seen.result.pooled;
  assert.deepEqual([pooled.games, pooled.events, pooled.lines], [24, 24, 24 * 20]);
  assert.ok(pooled.auc > 0.8 && pooled.interval[0] > 0.5);
  // A line without a fault, treated as the fault is, stays near one half.
  assert.ok(Math.abs(T2.beside.unmarked_lines.entropy.auc - 0.5) < 0.15, JSON.stringify(T2.beside.unmarked_lines));
  assert.equal(seen.result.top_fifth.entropy.games, 24);
  assert.ok(seen.result.top_fifth.entropy.hits >= 20);
  close(seen.result.top_fifth.entropy.by_chance, 24 * 0.2);
  // Noise comes out visible in about one batch of a hundred, as the threshold of p allows; this seed is not one of them.
  assert.deepEqual(words(writeGames("noise", 24, 24, (next) => next())), [["T1", NOISE], ["T2", NOISE]]);
  assert.deepEqual(words(writeGames("few", 12, 12, () => 1)), [["T1", TOO_FEW], ["T2", TOO_FEW]]);
});

test("the draws off the favourite are given for the events and their controls", () => {
  writeRun("draws", 1, [{ lines: game(["let a = 1;", 1, 2], ["let b = 1;", 1, 2], ["let c = 1;", 1], ["let d = 1;", 1], ["let e = 1;", 1]) }]);
  const batches = [open("draws", [{ run: 1, file: true, ...FAIL }])];
  const [place] = mark("draws.marks", batches, { "run-1": { html: "<script>\nlet a = 1;\nlet b = 1;\nlet c = 1;\nlet d = 1;\nlet e = 1;\n</script>", a: marked("run-1", [[2]]) } });
  const { draws, looks } = judge(scoreGames(batches, readLineMarks(batches, place).marks, quick), quick);
  assert.deepEqual([draws.events, draws.controls, draws.difference, draws.games], [1, 0.25, 0.75, 1]);
  assert.equal(looks[0].beside.second, null);
});

test("the script writes its files, reads the mended games, and repeats itself", () => {
  const start = (out) => spawnSync(process.execPath, [join(import.meta.dirname, "fault-line.mjs"), join(folder, out), join(folder, "seen.marks"), join(folder, "seen"), join(folder, "seen.jsonl"), "--bootstrap", "50", "--permutations", "50", "--mended", "2,4"], { encoding: "utf8" });
  const result = start("out");
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /^T1 (visible|noise) \(24 lines in 24 games\): entropy /);
  const written = readJson(join(folder, "out", "fault-line.json"));
  assert.deepEqual([written.looks.map(({ look }) => look), written.looks[0].beside.mended.games, written.parameters.mended], [["T1", "T2"], 2, [2, 4]]);
  assert.equal(readLines(join(folder, "out", "fault-line.scores.jsonl")).length, 24);
  assert.equal(result.stdout, start("again").stdout);
});

const digest = (...texts) => createHash("sha256").update(texts.join("\n")).digest("hex");
const fileOfOut = (...names) => readFileSync(join(folder, ...names), "utf8");

test("without the explorations the script writes what it wrote before them, byte for byte", () => {
  const { status, stdout, stderr } = spawnSync(process.execPath, [join(import.meta.dirname, "fault-line.mjs"), "--explore", join(folder, "bound"), join(folder, "seen.marks"), join(folder, "seen"), join(folder, "seen.jsonl"), "--bootstrap", "50", "--permutations", "50", "--mended", "2,4"], { encoding: "utf8" });
  assert.equal(status, 0, stderr);
  // The digest of the freeze changes with the hour it was made at. Taken with the code as it was before.
  const written = fileOfOut("bound", "fault-line.json").replace(digest(fileOfOut("seen.marks", "freeze.json")), "-");
  assert.equal(digest(stdout, written, fileOfOut("bound", "fault-line.scores.jsonl")), "784ac42cf87f1c192a1cf6a56053d8d9dc44857c27bde7b396fb08b7e2c52aa9");
});
