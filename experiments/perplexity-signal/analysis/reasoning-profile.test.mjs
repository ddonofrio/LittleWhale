// The reasoning of the request that writes the file, on figures worked out by hand, and failed against passed runs.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { batchesOf } from "./line-marks.mjs";
import { REASONING, longestRepeat, reasoningProfile } from "./reasoning-profile.mjs";
import { writeLines } from "./records.mjs";
import { random } from "./stats.mjs";
import { writeProgram } from "./testing/programs.mjs";

const folder = mkdtempSync(join(tmpdir(), "reasoning-profile-"));
after(() => rmSync(folder, { recursive: true, force: true }));
const place = (...names) => join(folder, ...names);
const close = (value, expected) => assert.ok(Math.abs(value - expected) < 1e-9, `${value}, not ${expected}`);
const quick = { ...REASONING, bootstrap: 100, permutations: 100 };
function open(batch, outcomes) {
  writeLines(place(`${batch}.jsonl`), outcomes.map(([number, passes]) => ({ run: number, file: true, passes })));
  return batchesOf([place(batch), place(`${batch}.jsonl`)], { task: "hello-python" }).batches;
}

test("the longest repetition counts the tokens that are each the one a fixed period before", () => {
  const of = (text, longest) => longestRepeat([...text].map((char) => ({ bytes: [...Buffer.from(char)] })), longest);
  assert.deepEqual([of("abcdef"), of("aaaa"), of("xabcabcabcy"), of("")], [0, 3, 6, 0]);
  assert.equal(of("abcabcabc", 2), 0);
});

test("the reasoning and the call of the first whole write have their figures, and what came before is counted", () => {
  const program = [[["print", 0.5], ["()", 0.1]]];
  writeProgram(place("one"), 1, "hello-python", [null, program, program], { more: [
    { thinking: [["a", "b", "c"]] },
    { line: { agent: "lead" }, thinking: [[["I", 1], ["see", 2.5, 2], ["see", 1.5], ["see", 0]]], text: [["Now"]] },
    { thinking: [["later"]] },
  ] });
  writeProgram(place("one"), 2, "hello-python", [null], { file: "" });
  const { runs: [run, none], runs_with_a_write: written, comparisons } = reasoningProfile(open("one", [[1, "yes"], [2, "no"]]), quick);
  assert.deepEqual([run.class, run.request, run.agent, run.requests_before, run.earlier_reasoning_tokens, run.impossible_values], ["passed", 2, "lead", 1, 3, 0]);
  const { thinking, tool_call: call } = run;
  assert.deepEqual([thinking.tokens, thinking.entropy.mean, thinking.entropy.largest, thinking.surprisal.mean, thinking.off_favourite], [4, 1.25, 2.5, 2.5, 0.25]);
  close(thinking.entropy.upper_tenth, 2.2);
  assert.deepEqual([thinking.entropy_above_1, thinking.entropy_above_2, thinking.longest_repeat], [50, 25, 2]);
  // With the marks of the call before and after the file.
  assert.deepEqual([call.tokens, call.entropy.largest, call.entropy_above_2], [4, 9, 50]);
  assert.deepEqual([none.request, written], [null, 1]);
  const { failed, passed, area, reason } = comparisons["thinking.entropy.mean"];
  assert.deepEqual([failed, passed, area, reason], [0, 1, null, "fewer than 20 runs, or than 5 on a side"]);
});

test("failed and passed runs are compared by each figure, and the script says the same and reads no run above the limit", () => {
  const next = random("reasoning");
  const outcomes = [];
  for (let number = 1; number <= 26; number++) {
    const fails = number % 3 === 0;
    // Run 1 writes without a thought, and so has no figure of its thinking but their number.
    const thinking = number === 1 ? undefined : [Array.from({ length: 10 }, () => ["a", (fails ? 2 : 1) * (0.5 + next() / 2)])];
    writeProgram(place("many"), number, "hello-python", [[["x = 1"]]], { more: [{ thinking }] });
    outcomes.push([number, fails ? "no" : "yes"]);
  }
  const result = reasoningProfile(open("many", outcomes), quick);
  const { failed, passed, area, interval, p } = result.comparisons["thinking.entropy.mean"];
  assert.deepEqual([failed, passed], [8, 17]);
  assert.ok(area > 0.9 && interval[0] > 0.8 && p < 0.05, `${area} ${interval} ${p}`);
  assert.deepEqual([result.comparisons["thinking.tokens"].passed, result.comparisons.requests_before.area], [18, 0.5]);
  const start = (...more) => spawnSync(process.execPath, [join(import.meta.dirname, "reasoning-profile.mjs"), "--task", "hello-python", ...more, place("many"), place("many.jsonl"), "--bootstrap", "100", "--permutations", "100"], { encoding: "utf8" });
  const { stdout, stderr } = start();
  const { task, batches, parameters, ...rest } = JSON.parse(stdout);
  assert.deepEqual([task, batches[0].runs, parameters], ["hello-python", 26, quick]);
  assert.deepEqual(rest, JSON.parse(JSON.stringify(result)));
  assert.match(stderr, /^26 of 26 runs wrote the file whole, 0 with impossible values\n/);
  assert.match(stderr, /\nthinking\.entropy\.mean: median \S+ in 8 failed, \S+ in 17 passed; area (?:0\.9\d\d|1\.000) \[/);
  writeFileSync(place("many", "run-26", "requests.jsonl"), "{");
  const limited = JSON.parse(start("--until", "25").stdout);
  assert.deepEqual([limited.until, limited.runs.length, limited.runs.at(-1).run], [25, 25, "run-25"]);
});
