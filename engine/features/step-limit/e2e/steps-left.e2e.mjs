// The step-limit feature's steps-left notice through the public API: the step that is told how many steps remain,
// counted in tool rounds and in requests; once per turn; never without a limit or without a notice; an agent's own
// value over the harness's; and the notice as a user message where nudges.noticePlacement says so.
import assert from "node:assert/strict";
import { call, covers, harness, lastUserText, say, test, toolResults } from "../../../testing/index.mjs";
import { stepsLeftText } from "../rule.mjs";

/** Files the agent reads, one per call, so no two calls are the same. */
const FILES = { "a.txt": "alpha", "b.txt": "bravo", "c.txt": "charlie", "d.txt": "delta", "e.txt": "echo" };

/** Reads of FILES, in order, then an answer. */
const reads = (count) => [...Object.keys(FILES).slice(0, count).map((name) => call("read", { file_path: name })), say("Done.")];

/** A harness whose lead reads, under the step-limit options given. */
function reader(t, options, script, spec = {}) {
  return harness(t, { features: ["step-limit"], agents: [{ tools: ["read"] }], files: FILES, options: { "step-limit": { stepCounting: "tool-rounds", stepLimitAction: "final-pass", ...options } }, script, ...spec });
}

/** For each request, the text of its last tool result, or "" when it has none. */
const lastResults = (h) => h.requests().map((request) => toolResults(request).at(-1)?.text ?? "");

/** How many tool results of the last request hold a steps-left notice. */
const noticesInLast = (h) => toolResults(h.requests().at(-1)).filter((result) => /tool calls left in this turn/.test(result.text)).length;

test("counting tool rounds, the result of the step after which that many steps remain tells the model how many, once", async (t) => {
  covers(t, "step-limit#steps-left-notice", "step-limit.stepsLeftNotice:typical");
  const h = await reader(t, { maxSteps: 4, stepsLeftNotice: 2 }, reads(4));
  const answer = await h.send("Read the files.");
  assert.equal(answer.text, "Done.");
  const results = lastResults(h);
  // Request 3 carries the result of the second read: two of four steps remain.
  assert.ok(results[2].endsWith(`\n\n${stepsLeftText(2)}`), results[2]);
  assert.match(results[2], /bravo/);
  for (const index of [1, 3]) assert.doesNotMatch(results[index], /tool calls left/);
  assert.equal(noticesInLast(h), 1);
});

test("counting requests, the smallest notice comes with the result of the step before the last", async (t) => {
  covers(t, "step-limit.stepsLeftNotice:min");
  const h = await reader(t, { maxSteps: 3, stepCounting: "requests", stepsLeftNotice: 1 }, reads(3));
  await h.send("Read the files.");
  const results = lastResults(h);
  assert.ok(results[2].endsWith(stepsLeftText(1)), results[2]);
  assert.doesNotMatch(results[1], /tool calls left/);
  assert.equal(noticesInLast(h), 1);
});

test("the largest notice is accepted, and a short turn under a large limit is not told", async (t) => {
  covers(t, "step-limit.stepsLeftNotice:max");
  const h = await reader(t, { maxSteps: 10000, stepsLeftNotice: 100 }, reads(2));
  const answer = await h.send("Read the files.");
  assert.equal(answer.reason, "completed");
  assert.equal(noticesInLast(h), 0);
});

test("with no notice, a turn that reaches its limit is never told how many steps are left", async (t) => {
  covers(t, "step-limit.stepsLeftNotice:unlimited");
  const h = await reader(t, { maxSteps: 3, stepsLeftNotice: null }, reads(3));
  await h.send("Read the files.");
  assert.ok(lastResults(h).every((text) => !/tool calls left/.test(text)));
});

test("with no step limit, the notice is never sent", async (t) => {
  covers(t, "step-limit#steps-left-notice");
  const h = await reader(t, { maxSteps: null, stepsLeftNotice: 2 }, reads(5));
  const answer = await h.send("Read the files.");
  assert.equal(answer.text, "Done.");
  assert.equal(noticesInLast(h), 0);
});

test("an agent's own notice replaces the harness's", async (t) => {
  covers(t, "step-limit.stepsLeftNotice:per-agent");
  const h = await reader(t, { maxSteps: 4, stepsLeftNotice: 2 }, reads(4), { agentOptions: { lead: { "step-limit": { stepsLeftNotice: 1 } } } });
  await h.send("Read the files.");
  const results = lastResults(h);
  assert.doesNotMatch(results[2], /tool calls left/);
  assert.ok(results[3].endsWith(stepsLeftText(1)), results[3]);
  assert.equal(noticesInLast(h), 1);
});

test("where notices go as user messages, the steps-left notice is one", async (t) => {
  covers(t, "step-limit#steps-left-notice");
  const h = await reader(t, { maxSteps: 3, stepsLeftNotice: 1 }, reads(3), {
    // Where the notice goes is the nudges feature's option.
    features: ["step-limit", "nudges"],
    options: { "step-limit": { maxSteps: 3, stepCounting: "tool-rounds", stepLimitAction: "final-pass", stepsLeftNotice: 1 }, nudges: { noticePlacement: "user-message" } },
  });
  await h.send("Read the files.");
  const third = h.requests()[2];
  assert.equal(lastUserText(third), stepsLeftText(1));
  assert.doesNotMatch(toolResults(third).at(-1).text, /tool calls left/);
});
