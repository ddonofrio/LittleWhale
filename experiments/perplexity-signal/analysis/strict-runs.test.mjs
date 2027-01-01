// Which runs had strict tools throughout, and the looks without the others.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { openBatch, readJson, write, writeJson, writeLines } from "./records.mjs";
import { strictRuns } from "./strict-runs.mjs";
import { fileOf, writeProgram } from "./testing/programs.mjs";

const folder = mkdtempSync(join(tmpdir(), "strict-runs-"));
after(() => rmSync(folder, { recursive: true, force: true }));
const place = (...names) => join(folder, ...names);
const start = (script, ...args) => {
  const { status, stdout, stderr } = spawnSync(process.execPath, [join(import.meta.dirname, script), ...args], { encoding: "utf8" });
  return { status, stdout, stderr };
};

const tool = (name, strict) => ({ type: "function", function: { name, ...(strict === undefined ? {} : { strict }) } });
const strict = { body: { tools: [tool("write", true), tool("read", true)] } };
const half = { body: { tools: [tool("write", true), tool("read")] } };
const planner = { body: { tools: [tool("let_through")] }, line: { agent: "planner" } };
const LINES = [["<script>"], ["let a = 1;"], ["let b = 2;"], ["let c = 3;"], ["let d = 4;"], ["</script>"]];
const batch = place("batch");
/** The requests of each run, each as the tools it offers and the status of its reply. */
const RUNS = [
  [strict, { ...strict, line: { status: null } }],
  [strict, { ...strict, line: { status: 400 } }, {}],
  [strict, half],
  [{}, {}],
  [strict, { ...strict, line: { status: 500 } }, {}],
  [strict, planner],
];
RUNS.forEach((more, index) => writeProgram(batch, index + 1, "pong", more.map(() => LINES), { more }));

test("a run is strict when each request that offers tools declares them all strict and no reply is a 400", () => {
  const { runs, strict: names, left_out: leftOut } = strictRuns(openBatch(batch));
  assert.deepEqual(names, ["run-1", "run-5"]);
  assert.deepEqual(leftOut, [
    { run: "run-2", reason: "1 replies with status 400" },
    { run: "run-3", reason: "1 of 2 requests that offer tools do not declare every tool strict" },
    { run: "run-4", reason: "no request offers tools" },
    { run: "run-6", reason: "1 of 2 requests that offer tools do not declare every tool strict" },
  ]);
  assert.deepEqual(runs[1], { run: "run-2", requests: 3, aside: 0, offering: 2, strict: 2, refused: 1, strict_run: false, not_strict: [], other_statuses: [{ request: 2, status: 400 }] });
  assert.deepEqual([runs[0].other_statuses, runs[4].other_statuses], [[{ request: 2, status: "no answer" }], [{ request: 2, status: 500 }]]);
});

test("the tools of an agent set aside need not be strict", () => {
  const { runs, strict: names } = strictRuns(openBatch(batch), ["planner"]);
  assert.deepEqual([names, runs[5].aside, runs[5].offering], [["run-1", "run-5", "run-6"], 1, 1]);
});

test("the script writes the list that the looks leave out, and each look names the file and the runs it dropped", () => {
  const list = place("strict.json");
  const made = start("strict-runs.mjs", "--aside", "planner", "--write", list, batch);
  assert.equal(made.status, 0, made.stderr);
  const names = ["run-2", "run-3", "run-4"];
  assert.deepEqual(readJson(list).left_out, names);
  assert.deepEqual(Object.keys(readJson(list).reasons), names);
  assert.deepEqual(JSON.parse(made.stdout).left_out.map(({ run }) => run), names);

  const outcomes = place("batch.jsonl");
  writeLines(outcomes, RUNS.map((_, index) => ({ run: index + 1, file: true, loads: index < 3 ? "no" : "yes" })));
  const left = (output) => [output.leave_out.file, output.leave_out.runs, output.batches[0].runs];
  const said = ["strict.json", names, 3];
  const quick = ["--bootstrap", "20", "--permutations", "20"];
  for (const [name, ...args] of [["whole-runs", batch, outcomes], ["first-call", batch]]) {
    const all = start(`${name}.mjs`, place(`${name}.all`), ...args, ...quick);
    const some = start(`${name}.mjs`, "--leave-out", list, place(name), ...args, ...quick);
    assert.deepEqual([all.status, some.status], [0, 0], some.stderr);
    assert.deepEqual(left(readJson(place(name, `${name}.json`))), said);
    assert.ok(!("leave_out" in readJson(place(`${name}.all`, `${name}.json`))));
  }
  // The marks of a run that is left out stay in the frozen folder, and only the runs kept are looked at.
  for (const run of ["run-1", "run-2", "run-3"]) {
    writeJson(place("marks", `${run}.a.json`), { run, defects: [{ lines: [3], items: ["loads"], missing: false, sure: true, why: "x" }], note: "" });
    write(place("marks", `${run}.html`), fileOf(LINES));
  }
  assert.equal(start("line-marks.mjs", place("marks"), batch, outcomes).status, 0);
  const fault = start("fault-line.mjs", "--leave-out", list, place("fault"), place("marks"), batch, outcomes, ...quick);
  assert.equal(fault.status, 0, fault.stderr);
  const written = readJson(place("fault", "fault-line.json"));
  assert.deepEqual([...left(written), written.marks.games], [...said, 1]);
  const profiled = start("file-profile.mjs", "--leave-out", list, batch, outcomes);
  assert.deepEqual([left(JSON.parse(profiled.stdout)), JSON.parse(profiled.stdout).runs.map(({ run }) => run)], [said, ["run-1", "run-5", "run-6"]]);
});

test("a list that names a run of no batch is refused, and so is one without names", () => {
  writeJson(place("strange.json"), { left_out: ["run-9"] });
  assert.match(start("first-call.mjs", "--leave-out", place("strange.json"), place("no"), batch).stderr, /leaves out run-9, which is no run of these batches/);
  writeJson(place("empty.json"), {});
  assert.match(start("first-call.mjs", "--leave-out", place("empty.json"), place("no"), batch).stderr, /has no list left_out/);
});
