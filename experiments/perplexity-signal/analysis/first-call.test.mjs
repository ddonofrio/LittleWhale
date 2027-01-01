// The looks at the first call of a run, on small run folders written here: which side a run is on, which tokens are
// scored, what the draw of the choice says, and the three words.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { NOISE, TOO_FEW, VISIBLE } from "./looks.mjs";
import { FIRST_CALL, judge, scoreRuns } from "./first-call.mjs";
import { openBatch, readJson, readLines, requestFolder, write, writeJson, writeLines } from "./records.mjs";
import { random } from "./stats.mjs";

const folder = mkdtempSync(join(tmpdir(), "first-call-"));
after(() => rmSync(folder, { recursive: true, force: true }));
const quick = { ...FIRST_CALL, permutations: 400, bootstrap: 400 };
const close = (value, expected) => assert.ok(Math.abs(value - expected) < 1e-9, `${value}, not ${expected}`);

const OFFERED = ["subagent", "present"];
// As the model writes them: the name of the one tool begins in the token of the mark before it, that of the other does not.
const PIECES = { "mini-builder": [[10, "="], [11, "mini"], [12, "-builder"]], subagent: [[21, "=sub"], [22, "agent"]] };

/**
 * Writes a run whose first reply thinks and then calls `tool`. `before` are the surprisals of the tokens of the thought,
 * `choice` that of the token with the mark before the name, and `name` that of each later token of the name; an entropy
 * is half the surprisal; `said` is the text of each token of the thought. `rival` is `[id, p]` of a token that the model liked better than the token of the choice, `p`
 * the probability of that token, and `opens` the id of the token that opens the call.
 */
function writeRun(batch, number, { tool, said = "t", before = [1], choice = 1, name = 1, rival = null, p = null, opens = 2, calls = [tool], tools = OFFERED }) {
  const run = join(folder, batch, `run-${number}`);
  const request = join(run, "requests", requestFolder(1));
  writeLines(join(run, "requests.jsonl"), [{ n: 1, path: "/v1/chat/completions", agent: "lead", extends: null, tools }]);
  writeJson(join(request, "request.json"), { messages: [{ role: "user", content: "x" }] });
  write(join(request, "response.sse"), [...calls.map((one, at) => `data: ${JSON.stringify({ choices: [{ delta: { tool_calls: [{ index: at, function: { name: one, arguments: "{}" } }] } }] })}\n\n`), "data: [DONE]\n\n"].join(""));
  let i = 0;
  const token = (id, text, phase, surprisal, top = [{ id, logprob: -surprisal }]) => {
    const rank = top.findIndex((entry) => entry.id === id) + 1;
    return { i: i++, id, bytes: [...Buffer.from(text)], logprob: -surprisal, entropy: surprisal / 2, margin: top.length > 1 ? top[0].logprob - top[1].logprob : 1, rank, phase, top };
  };
  const pieces = PIECES[tool] ?? [];
  const first = p === null ? choice : -Math.log(p);
  writeLines(join(request, "generated.jsonl"), [
    ...before.map((value) => token(1, said, "thinking", value)),
    ...(tool ? [token(opens, "<tool_call>\n<function", "tool_call", 9)] : []),
    ...pieces.map(([id, text], at) => (at ? token(id, text, "tool_call", name) : token(id, text, "tool_call", first, rival ? [{ id: rival[0], logprob: Math.log(rival[1]) }, { id, logprob: -first }] : undefined))),
    ...(tool ? [token(3, ">\n</function>\n</tool_call>", "tool_call", 9)] : []),
    token(4, "", "end", 9),
  ]);
}
const scoresOf = (...batches) => scoreRuns(batches.map((batch) => ({ batch, runs: openBatch(join(folder, batch)) })), quick);
const looksOf = (scores) => Object.fromEntries(judge(scores, quick).looks.map((look) => [look.look, look]));
const values = (count, scale, next) => Array.from({ length: count }, () => scale * (0.5 + next()));

test("the first call says the side, and each look scores its own tokens of the reply", () => {
  writeRun("parts", 1, { tool: "mini-builder", before: [0, 1, 2, 3, 4], choice: 5, name: 2 });
  writeRun("parts", 2, { tool: "subagent", before: [2], choice: 3, name: 1 });
  // The first call counts, whatever comes after it.
  writeRun("parts", 3, { tool: "subagent", calls: ["subagent", "mini-builder"] });
  const [wrong, right, mixed] = scoresOf("parts");
  assert.deepEqual([wrong.side, wrong.tool, right.side, right.tool, mixed.side], ["events", "mini-builder", "controls", "subagent", "controls"]);
  // Before: 0 1 2 3 4, of which the upper quantile.
  assert.deepEqual([wrong.L9.left_out, wrong.L9.tokens], [null, 5]);
  close(wrong.L9.signals.surprisal, 3.6);
  close(wrong.L9.signals.entropy, 1.8);
  // The name: "mini" and "-builder", and not the mark before them; "=sub" and "agent", of which the largest.
  assert.deepEqual([wrong.L10.tokens, right.L10.tokens], [2, 2]);
  close(wrong.L10.signals.surprisal, 2);
  close(right.L10.signals.surprisal, 3);
  // The choice: the one token with the mark before the name, which on one side is the name's first token too.
  assert.deepEqual([wrong.L11.tokens, right.L11.tokens, wrong.draw.id, right.draw.id], [1, 1, 10, 21]);
  close(wrong.L11.signals.surprisal, 5);
  close(wrong.L11.signals.entropy, 2.5);
  close(right.L11.signals.surprisal, 3);
});

test("a reply without a call, a call with nothing before it, and a name that is not in the tokens are left out and counted", () => {
  writeRun("out", 1, { tool: null, calls: [] });
  writeRun("out", 2, { tool: "subagent", before: [] });
  // The reply says it called a tool whose name its tokens do not hold.
  writeRun("out", 3, { tool: "subagent", calls: ["present"] });
  // A surprisal below zero is a probability above one.
  writeRun("out", 4, { tool: "mini-builder", before: [1, -1] });
  writeRun("out", 5, { tool: "mini-builder" });
  writeRun("out", 6, { tool: "subagent" });
  const scores = scoresOf("out");
  const { L9, L10, L11 } = looksOf(scores);
  assert.deepEqual(scores.map(({ side }) => side), [null, "controls", "controls", "events", "events", "controls"]);
  assert.deepEqual(L9.left_out, { no_call: 1, nothing_before: 1, impossible_values: 1 });
  for (const look of [L10, L11]) assert.deepEqual([look.left_out, look.events, look.controls], [{ no_call: 1, no_name: 1, impossible_values: 0 }, 2, 2]);
  assert.deepEqual([L9.events, L9.controls], [1, 2]);
  assert.equal(L9.verdict, TOO_FEW);
});

test("a more uncertain thought before a wrong call is visible in L9 alone, and a more uncertain choice in L11 alone", () => {
  const cases = { thought: [(wrong) => [wrong ? 1.8 : 1, 1], "L9", "L11"], choice: [(wrong) => [1, wrong ? 1.8 : 1], "L11", "L9"] };
  for (const [batch, [scaleOf, seen, unseen]] of Object.entries(cases)) {
    const next = random(batch);
    for (let number = 1; number <= 100; number++) {
      const wrong = number % 5 < 2;
      const [thought, choice] = scaleOf(wrong);
      writeRun(batch, number, { tool: wrong ? "mini-builder" : "subagent", before: values(30, thought, next), choice: choice * (0.5 + next()), name: 0.5 + next() });
    }
    const looks = looksOf(scoresOf(batch));
    assert.deepEqual([looks[seen].verdict, looks[unseen].verdict], [VISIBLE, NOISE], JSON.stringify(looks, null, 1));
    // The surprisal of the drawn token says which token it was, so the choice has its word from the entropy alone.
    assert.deepEqual([Object.keys(looks.L9.signals), Object.keys(looks.L11.signals)], [["surprisal", "entropy"], ["entropy"]]);
    for (const name of [seen, unseen]) assert.deepEqual([looks[name].events, looks[name].controls], [40, 60]);
  }
});

test("the draw of the choice says how often the model's favourite was drawn and what the other side's token weighed", () => {
  // Wrong calls: the right tool's token was the favourite in two of three, and in the third it was not among the alternatives.
  writeRun("draw", 1, { tool: "mini-builder", p: 0.3, rival: [21, 0.6] });
  writeRun("draw", 2, { tool: "mini-builder", p: 0.2, rival: [21, 0.7] });
  writeRun("draw", 3, { tool: "mini-builder", p: 0.9 });
  // Right calls: the favourite was drawn, and once another token, which is not the wrong tool's, was liked better.
  writeRun("draw", 4, { tool: "subagent", p: 0.8 });
  writeRun("draw", 5, { tool: "subagent", p: 0.4, rival: [99, 0.5] });
  const scores = scoresOf("draw");
  const { draws } = judge(scores, quick);
  assert.deepEqual([scores[0].draw.id, scores[0].draw.rank, scores[0].draw.favourite, scores[0].draw.other_side], [10, 2, 21, 21]);
  close(scores[0].draw.p, 0.3);
  close(scores[0].draw.other_side_p, 0.6);
  assert.equal(scores[2].draw.other_side_p, null);
  assert.deepEqual([draws.events.runs, draws.events.tools, draws.events.drawn_was_the_favourite, draws.events.other_side_was_the_favourite, draws.events.other_side_among_the_alternatives], [3, { "mini-builder": 3 }, 1, 2, 2]);
  close(draws.events.median_p_of_the_drawn, 0.3);
  close(draws.events.median_p_of_the_other_side, 0.65);
  assert.deepEqual([draws.controls.runs, draws.controls.drawn_was_the_favourite, draws.controls.other_side_was_the_favourite, draws.controls.other_side_among_the_alternatives, draws.controls.median_p_of_the_other_side], [2, 1, 0, 0, null]);
  assert.deepEqual([draws.same_place, draws.events.drawn, draws.events.before, draws.controls.drawn], [true, { '10 "="': 3 }, { 2: 3 }, { '21 "=sub"': 2 }]);
  // A call that opens with other tokens chooses its tool at another place, and the draws say so.
  writeRun("draw", 6, { tool: "subagent", opens: 5 });
  const apart = judge(scoresOf("draw"), quick).draws;
  assert.deepEqual([apart.same_place, apart.controls.before], [false, { 2: 2, 5: 1 }]);
});

test("the names that the thought holds before the call are counted on each side", () => {
  const runs = [["mini-builder", "x"], ["mini-builder", "the mini-builder"], ["subagent", "the mini-builder"], ["subagent", "a subagent, mini-builder"], ["subagent", "a subagent"]];
  runs.forEach(([tool, said], at) => writeRun("names", at + 1, { tool, said }));
  writeRun("names", 6, { tool: null, calls: [] });
  const scores = scoresOf("names");
  assert.deepEqual(scores.map(({ named }) => named), [[], ["mini-builder"], ["mini-builder"], ["mini-builder", "subagent"], ["subagent"], null]);
  // The name in the call itself does not count.
  assert.deepEqual(judge(scores, quick).names, { neither: { events: 1, controls: 0 }, "mini-builder": { events: 1, controls: 1 }, subagent: { events: 0, controls: 1 }, "mini-builder and subagent": { events: 0, controls: 1 } });
});

test("a run name in two batches is refused", () => {
  for (const batch of ["one", "two"]) writeRun(batch, 1, { tool: "subagent" });
  assert.throws(() => scoresOf("one", "two"), /run-1 is in two batches, one and two/);
});

test("the script reads several batches, writes both files, and repeats itself", () => {
  writeRun("second", 1, { tool: "mini-builder" });
  writeRun("third", 31, { tool: "subagent" });
  const start = (out) => spawnSync(process.execPath, [join(import.meta.dirname, "first-call.mjs"), join(folder, out), join(folder, "second"), join(folder, "third"), "--bootstrap", "50", "--permutations", "50"], { encoding: "utf8" });
  const result = start("out");
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /^L9 not enough events \(1 calls to a tool that was not offered, 1 to one that was\)/);
  assert.match(result.stdout, /^L11 left out: no_call 0, no_name 0, impossible_values 0$/m);
  assert.match(result.stdout, /^The token where the tool is chosen: every run wrote the same tokens of the call before it$/m);
  assert.match(result.stdout, /^The token where the tool is chosen, calls to a tool that was not offered \(1 runs\): drawn 10 "=" in 1$/m);
  assert.match(result.stdout, /^The token where the tool is chosen, calls to a tool that was not offered \(1 runs\): the drawn token was the model's favourite in 1,/m);
  const written = readJson(join(folder, "out", "first-call.json"));
  assert.deepEqual([written.looks.map(({ look }) => look), written.batches, written.thresholds.events], [["L9", "L10", "L11"], [{ batch: "second", runs: 1 }, { batch: "third", runs: 1 }], 30]);
  const lines = readLines(join(folder, "out", "first-call.scores.jsonl"));
  assert.deepEqual(lines.map(({ run, side }) => [run, side]), [["run-1", "events"], ["run-31", "controls"]]);
  assert.equal(lines[0].draw.top, undefined);
  assert.equal(result.stdout, start("again").stdout);
});
