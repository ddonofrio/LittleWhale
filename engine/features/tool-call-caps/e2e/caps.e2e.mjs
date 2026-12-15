// The tool-call-caps feature through the public API: a call past its cap, counts that start again each turn, a cap
// that forces the final pass, a cap shared by several tools, and steps whose calls are all refused.
import assert from "node:assert/strict";
import { call, covers, harness, say, test, toolResults } from "../../../testing/index.mjs";
import { BUDGET_EXHAUSTED_NUDGE } from "../../step-limit/rule.mjs";
import { capText } from "../rule.mjs";

/** The features this file's harnesses mount: the caps force step-limit's final pass. */
const FEATURES = ["step-limit", "tool-call-caps"];

/** The features of a test whose calls the environment feature refuses. */
const REFUSING = [...FEATURES, "environment"];

/** A write of one file. */
const write = (name) => call("write", { file_path: name, content: name });

/** A read outside the environment, which the environment feature refuses. */
const away = (n) => call("read", { file_path: `/etc/littlewhale-away-${n}.txt` });

/** A harness whose lead reads and writes, with the caps given. */
function capped(t, options, script, features = FEATURES) {
  return harness(t, { features, agents: [{ tools: ["read", "write"] }], files: { "a.txt": "alpha", "b.txt": "bravo" }, options: { "tool-call-caps": options }, script });
}

test("a call past its tool's cap is not run, and its result is the cap's notice", async (t) => {
  covers(t, "tool-call-caps#past-cap-not-run", "tool-call-caps.toolCaps:one");
  const h = await capped(t, { toolCaps: [{ tools: ["write"], max: 2, then: "notice" }] }, [write("1.txt"), write("2.txt"), write("3.txt"), say("Done.")]);
  await h.send("Write three files.");
  const files = await h.files();
  assert.deepEqual(["1.txt", "2.txt", "3.txt"].map((name) => name in files), [true, true, false]);
  assert.ok(toolResults(h.requests()[3]).at(-1).text.startsWith(`Error: ${capText("write", 2)}`));
});

test("the counts of the caps start again with each turn", async (t) => {
  covers(t, "tool-call-caps#reset-each-turn");
  const h = await capped(t, { toolCaps: [{ tools: ["write"], max: 1, then: "notice" }] }, [write("1.txt"), say("One."), write("2.txt"), say("Two.")]);
  await h.send("Write one file.");
  await h.send("Write another.");
  const files = await h.files();
  assert.ok("1.txt" in files && "2.txt" in files);
});

test("a call past a cap that ends in a final answer is not run, and the next request is the final pass", async (t) => {
  covers(t, "tool-call-caps#final-answer-forces-final-pass");
  const h = await capped(t, { toolCaps: [{ tools: ["write"], max: 1, then: "final-answer" }] }, [write("1.txt"), write("2.txt"), say("Done.")]);
  const answer = await h.send("Write two files.");
  assert.equal(answer.text, "Done.");
  assert.equal("2.txt" in (await h.files()), false);
  assert.deepEqual(h.requests().map((request) => request.body.tool_choice ?? null), [null, null, "none"]);
});

test("calls to any tool a cap names count against its one count", async (t) => {
  covers(t, "tool-call-caps#shared-cap", "tool-call-caps.toolCaps:many");
  const toolCaps = [{ tools: ["edit"], max: 5, then: "notice" }, { tools: ["re*", "write"], max: 2, then: "notice" }];
  const h = await capped(t, { toolCaps }, [call("read", { file_path: "a.txt" }), write("1.txt"), call("read", { file_path: "b.txt" }), say("Done.")]);
  await h.send("Read and write.");
  const results = h.requests()[3];
  assert.match(toolResults(h.requests()[1]).at(-1).text, /alpha/);
  assert.ok(toolResults(results).at(-1).text.startsWith(`Error: ${capText("read", 2)}`));
});

test("with no caps, a tool runs as often as the model calls it", async (t) => {
  covers(t, "tool-call-caps.toolCaps:empty", "preset:kilo");
  const h = await harness(t, { features: FEATURES, preset: "kilo", agents: [{ tools: ["write"] }], script: [write("1.txt"), write("2.txt"), write("3.txt"), write("4.txt"), say("Done.")] });
  await h.send("Write four files.");
  assert.equal(Object.keys(await h.files()).filter((name) => name.endsWith(".txt")).length, 4);
});

test("after two steps whose calls were all refused, the last result gets the budget notice and the next request is the final pass", async (t) => {
  covers(t, "tool-call-caps#fruitless-forces-final-pass", "tool-call-caps.maxFruitlessSteps:typical");
  const h = await capped(t, { maxFruitlessSteps: 2 }, [away(1), away(2), say("I could not read them.")], REFUSING);
  const answer = await h.send("Read those files.");
  assert.equal(answer.text, "I could not read them.");
  const requests = h.requests();
  assert.deepEqual(requests.map((request) => request.body.tool_choice ?? null), [null, null, "none"]);
  const last = toolResults(requests[2]).at(-1).text;
  assert.ok(last.includes(BUDGET_EXHAUSTED_NUDGE), last);
});

test("under littlewhale, two steps whose calls were all refused do not end the use of tools, and the third does", async (t) => {
  covers(t, "tool-call-caps#fruitless-forces-final-pass", "preset:littlewhale");
  const h = await harness(t, { features: REFUSING, preset: "littlewhale", agents: [{ tools: ["read", "write"] }], script: [away(1), away(2), away(3), say("I could not read them.")] });
  const answer = await h.send("Read those files.");
  assert.equal(answer.text, "I could not read them.");
  const requests = h.requests();
  assert.deepEqual(requests.map((request) => request.body.tool_choice ?? null), [null, null, null, "none"]);
  const [first, second, third] = requests.slice(1).map((request) => toolResults(request).at(-1).text);
  assert.ok(!first.includes(BUDGET_EXHAUSTED_NUDGE) && !second.includes(BUDGET_EXHAUSTED_NUDGE), second);
  assert.ok(third.includes(BUDGET_EXHAUSTED_NUDGE), third);
});

test("with one refused step allowed, the first fruitless step forces the final pass", async (t) => {
  covers(t, "tool-call-caps.maxFruitlessSteps:min");
  const h = await capped(t, { maxFruitlessSteps: 1 }, [away(1), say("Refused.")], REFUSING);
  await h.send("Read that file.");
  assert.deepEqual(h.requests().map((request) => request.body.tool_choice ?? null), [null, "none"]);
});

test("the largest number of refused steps is accepted, and a few refused steps force nothing", async (t) => {
  covers(t, "tool-call-caps.maxFruitlessSteps:max");
  const h = await capped(t, { maxFruitlessSteps: 100 }, [away(1), away(2), away(3), say("Refused.")], REFUSING);
  const answer = await h.send("Read those files.");
  assert.equal(answer.text, "Refused.");
  assert.ok(h.requests().every((request) => request.body.tool_choice === undefined));
});

test("with no limit on refused steps, refused calls never force the final pass", async (t) => {
  covers(t, "tool-call-caps.maxFruitlessSteps:unlimited");
  const h = await capped(t, { maxFruitlessSteps: null }, [away(1), away(2), away(3), away(4), say("Refused.")], REFUSING);
  await h.send("Read those files.");
  assert.equal(h.requests().length, 5);
  assert.ok(h.requests().every((request) => request.body.tool_choice === undefined));
});
