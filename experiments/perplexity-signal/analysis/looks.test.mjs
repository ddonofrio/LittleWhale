// The five looks: the verdict rule, the parts on tokens written by hand, and the three words on synthetic recordings.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { freeze, readFrozen } from "./events.mjs";
import { LOOKS, NOISE, TOO_FEW, VISIBLE, controlPool, groupsOf, prepare, runLooks, verdictOf, verdictOfLook } from "./looks.mjs";
import { openBatch, openRun, readJson, writeJson, writeLines } from "./records.mjs";
import { random, quantile } from "./stats.mjs";
import { writeBatch } from "./testing/synthetic.mjs";

const folder = mkdtempSync(join(tmpdir(), "looks-"));
after(() => rmSync(folder, { recursive: true, force: true }));
const quick = { ...LOOKS, permutations: 400, bootstrap: 400 };
const open = (variant) => {
  const batch = join(folder, variant);
  if (!existsSync(batch)) {
    writeBatch(batch, { variant });
    freeze(openBatch(batch), join(batch, "markings"));
  }
  const runs = openBatch(batch);
  return [runs, readFrozen(runs, join(batch, "markings"))];
};

const strong = { auc: 0.65, interval: [0.51, 0.8], p: 0.009, by_group: { a: 0.6, b: 0.7, c: 0.4 } };

test("up to three runs are judged one by one, and more of them as three groups in the order of their numbers", () => {
  const names = (count) => Array.from({ length: count }, (_, index) => `run-${index + 1}`);
  assert.deepEqual(groupsOf(names(3)), { "run-1": ["run-1"], "run-2": ["run-2"], "run-3": ["run-3"] });
  assert.deepEqual(groupsOf(names(2)), { "run-1": ["run-1"], "run-2": ["run-2"] });
  const thirty = groupsOf(names(30).reverse());
  assert.deepEqual(Object.keys(thirty), ["run-1 to run-10", "run-11 to run-20", "run-21 to run-30"]);
  assert.deepEqual(thirty["run-11 to run-20"], names(20).slice(10));
  assert.deepEqual(Object.values(groupsOf(names(5))).map((group) => group.length), [2, 2, 1]);
});

test("a look is visible only when it meets every condition of the rule", () => {
  const word = (more, events = 30) => verdictOfLook(events, { signal: { ...strong, ...more } });
  assert.equal(word({}), VISIBLE);
  assert.equal(word({ auc: 0.649 }), NOISE);
  assert.equal(word({ interval: [0.5, 0.8] }), NOISE);
  assert.equal(word({ p: 0.01 }), NOISE);
  assert.equal(word({ by_group: { a: 0.7, b: 0.5, c: null } }), NOISE);
  assert.equal(word({}, 29), TOO_FEW);
  assert.equal(verdictOfLook(30, { weak: { ...strong, auc: 0.5 }, strong }), VISIBLE);
  assert.equal(verdictOfLook(30, { one: { ...strong, auc: 0.5 }, other: { ...strong, p: 0.5 } }), NOISE);
});

test("the batch has the word of the looks that had events enough", () => {
  assert.equal(verdictOf([NOISE, VISIBLE, TOO_FEW]), VISIBLE);
  assert.equal(verdictOf([NOISE, NOISE, NOISE]), NOISE);
  assert.equal(verdictOf([NOISE, NOISE, TOO_FEW]), NOISE);
  assert.equal(verdictOf([TOO_FEW, TOO_FEW, TOO_FEW]), TOO_FEW);
});

test("a planted effect is visible in every look, in each of its signals", () => {
  const { result } = runLooks(...open("effect"), quick);
  assert.equal(result.verdict, VISIBLE);
  assert.deepEqual(result.visible, ["L1", "L2", "L3", "L4", "L5"]);
  for (const look of result.looks) {
    assert.ok(look.events >= 30);
    for (const [name, signal] of Object.entries(look.signals)) assert.ok(signal.auc > 0.8 && signal.p < 0.01, `${look.look} ${name} ${signal.auc}`);
  }
  assert.equal(result.parameters.window, 64);
  assert.ok(result.freeze.files.length);
});

test("the same events over values that know nothing of them are noise", () => {
  const { result } = runLooks(...open("none"), quick);
  assert.equal(result.verdict, NOISE, JSON.stringify(result.looks, null, 1));
  assert.ok(result.looks.every((look) => look.verdict === NOISE));
});

test("a strong effect on a few events is not enough events", () => {
  const { result } = runLooks(...open("few"), quick);
  assert.equal(result.verdict, TOO_FEW);
  assert.equal(result.not_enough_events.length, 5);
});

test("the same seed gives the same figures and verdict", () => {
  assert.deepEqual(runLooks(...open("few"), quick), runLooks(...open("few"), quick));
  const other = runLooks(...open("few"), { ...quick, seed: "2" });
  assert.equal(other.result.verdict, TOO_FEW);
  assert.notDeepEqual(other.scores, runLooks(...open("few"), quick).scores);
});

test("the controls of an event match it and stay outside every event", () => {
  const [runs, markings] = open("none");
  const replies = prepare(runs, markings, LOOKS);
  const clean = (reply, at) => reply.covered[at + 1] === reply.covered[Math.max(0, at - 63)];
  const pool = controlPool(replies, LOOKS, clean);
  const next = random("t");
  let seen = 0;
  for (const reply of replies) {
    for (const { anchor } of reply.events) {
      const controls = pool(reply, anchor, next, true);
      assert.ok(controls.length <= LOOKS.controls);
      controls.forEach((control, index) => {
        seen++;
        assert.equal(control.reply.run, reply.run);
        assert.equal(control.reply.agent, reply.agent);
        assert.equal(control.reply.rows[control.at].phase, reply.rows[anchor].phase);
        assert.equal(control.reply.rows[control.at].group, reply.rows[anchor].group);
        assert.ok(Math.abs(control.at / (control.reply.rows.length - 1) - anchor / (reply.rows.length - 1)) <= 0.15 + 1e-9);
        for (const event of control.reply.all) assert.ok(control.at < event.outer.start || control.at - 63 >= event.outer.end);
        for (const other of controls.slice(index + 1)) assert.ok(other.reply !== control.reply || Math.abs(other.at - control.at) >= 64);
      });
    }
  }
  assert.ok(seen > 100);
});

test("the first look scores the 64 tokens that end with the first wrong one", () => {
  const [runs, markings] = open("none");
  const { scores } = runLooks(runs, markings, { ...quick, permutations: 1, bootstrap: 1 });
  const item = scores.find((score) => score.look === "L1");
  const event = markings.agreed.find((other) => other.run === item.run && other.request === item.request && other.anchor === item.at);
  assert.ok(event);
  const tokens = prepare(runs, markings, LOOKS).find((reply) => reply.run === item.run && reply.request === item.request).tokens.slice(item.at - 63, item.at + 1);
  assert.deepEqual(item.signals.entropy.events, [quantile(tokens.map((token) => token.entropy), 0.9)]);
});

/** A run of one reply, a call whose `content` is the given tokens `[text, surprisal, entropy, rank]`. */
function tiny(name, content) {
  const run = join(folder, name, "run-1");
  const head = ["<tool_call>", "\n", "<", "function", "=", "write", ">", "\n", "<", "parameter", "=", "content", ">", "\n"].map((text) => [text, 0, 1, 1]);
  const tail = ["\n", "</", "parameter", ">", "\n", "</tool_call>"].map((text) => [text, 0, 1, 1]);
  const line = { n: 1, path: "/v1/chat/completions", agent: "builder", extends: null, tools: ["write"] };
  writeLines(join(run, "requests.jsonl"), [line]);
  writeJson(join(run, "requests", "0001", "request.json"), { messages: [{ role: "user", content: "x" }] });
  writeLines(join(run, "requests", "0001", "generated.jsonl"), [...head, ...content, ...tail].map(([text, surprisal, entropy, rank], i) => ({ i, id: 1, position: i, bytes: [...Buffer.from(text)], logprob: -surprisal, entropy, margin: 1, rank, phase: "tool_call" })));
  return { runs: [openRun(run)], offset: head.length };
}
const agreedAt = (start, end) => ({ run: "run-1", request: 1, agent: "builder", side: "generated", start, end, anchor: start, types: ["defect"], reasons: [], outer: { start, end } });
const by = (scores, look) => scores.filter((score) => score.look === look);

test("a defect line is compared with the other lines of its file that say something", () => {
  // Lines: "a b" (surprisals 1, 2), "}" (no content), "c d" (3, 5: the defect), "e" (4).
  const { runs, offset } = tiny("lines", [["a", 1, 1, 1], [" b", 2, 1, 1], ["\n", 0, 1, 1], ["}", 9, 1, 1], ["\n", 0, 1, 1], ["c", 3, 1, 1], [" d", 5, 1, 1], ["\n", 0, 1, 1], ["e", 4, 1, 1]]);
  const [item] = by(runLooks(runs, { agreed: [agreedAt(offset + 5, offset + 7)], disputed: [] }, { ...quick, quantile: 1 }).scores, "L2");
  assert.deepEqual(item.signals.surprisal, { events: [5], controls: [2, 4] });
});

test("the fourth look gives the share of unlucky draws and of favourites that an event follows", () => {
  // 200 sure tokens; unlucky draws at 10 and 150; an event of two tokens at 20.
  const { runs, offset } = tiny("draws", Array.from({ length: 200 }, (_, index) => ["a", 1, 0.1, index === 10 || index === 150 ? 2 : 1]));
  const { result } = runLooks(runs, { agreed: [agreedAt(offset + 20, offset + 22)], disputed: [] }, { ...quick, controls: 1000, place_tolerance: 1 });
  const look = result.looks.find((other) => other.look === "L4");
  // Favourites followed: 0 to 20 without 10, so 20. Token 21 lies inside the event. The others: 22 to 199 without 150, 177.
  assert.deepEqual([look.details.unlucky_draws, look.details.events_in_calls, look.events], [2, 1, 1]);
  assert.equal(look.details.share_followed_after_unlucky, 0.5);
  assert.ok(Math.abs(look.details.share_followed_after_favourite - 20 / 197) < 1e-12);
  assert.ok(Math.abs(look.signals.followed_by_event.auc - (0.5 + (0.5 - 20 / 197) / 2)) < 1e-12);
});

const script = (name, ...args) => spawnSync(process.execPath, [join(import.meta.dirname, name), ...args], { encoding: "utf8" });

test("the scripts run in their order, and the looks refuse without a freeze and without soundness", () => {
  const batch = join(folder, "scripts");
  writeBatch(batch, { variant: "few" });
  const at = (name) => join(folder, "work", name);
  const markings = join(batch, "markings");
  const looks = () => script("looks.mjs", batch, markings, at("soundness"), at("looks"), "--permutations", "50", "--bootstrap", "50");
  const works = (result) => assert.equal(result.status, 0, result.stderr);
  const refuses = (result, pattern) => { assert.equal(result.status, 1); assert.match(result.stderr, pattern); assert.ok(!existsSync(at("looks"))); };

  works(script("blind-bundle.mjs", batch, at("bundle")));
  refuses(looks(), /not frozen/);
  assert.equal(script("series.mjs", batch, markings, at("series")).status, 1);
  works(script("freeze-events.mjs", batch, markings));
  refuses(looks(), /no soundness result/);
  works(script("soundness.mjs", batch, at("soundness")));
  works(script("signals.mjs", batch, at("signals"), "--quantile", "0.95"));
  assert.equal(readJson(join(at("signals"), "parameters.json")).quantile, 0.95);
  works(looks());
  assert.equal(readJson(join(at("looks"), "looks.json")).parameters.permutations, 50);
  works(script("series.mjs", batch, markings, at("series")));
  const page = readFileSync(join(at("series"), "series.html"), "utf8");
  assert.equal(page.match(/<h2>/g).length, 3);
  assert.match(page, /class="agreed"/);
  assert.match(page, /class="disputed"/);
  assert.doesNotMatch(page, /<script|src=|href=/);

  const file = join(markings, "run-1.ana.events.jsonl");
  writeLines(file, readFileSync(file, "utf8").trim().split("\n").slice(1).map((line) => JSON.parse(line)));
  rmSync(at("looks"), { recursive: true });
  refuses(looks(), /changed after the freeze/);
});
