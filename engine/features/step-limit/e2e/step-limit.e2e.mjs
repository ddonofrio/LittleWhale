// The step-limit feature through the public API: Kilo Code's last-step prompt, Unsloth Studio's final pass and its
// retry, the turn that ends without an answer, steps that do not count, tools turned off, and the limit's range.
import assert from "node:assert/strict";
import { call, covers, harness, lastUserText, say, test, toolNames, toolResults } from "../../../testing/index.mjs";
import { BUDGET_EXHAUSTED_NUDGE, FINAL_ANSWER_RETRY_NUDGE, FINAL_ANSWER_TOOL_LIMIT_MESSAGE, MAX_STEPS_PROMPT } from "../rule.mjs";

/** The features this file's harnesses mount: an end-to-end test runs exactly the features it names. */
const FEATURES = ["step-limit"];

/** Files the agent reads, one per call, so no two calls are the same. */
const FILES = { "a.txt": "alpha", "b.txt": "bravo", "c.txt": "charlie", "d.txt": "delta", "e.txt": "echo" };

/** A read of one of FILES. */
const read = (name) => call("read", { file_path: name });

/** The tool results the lead's session holds, in order, with whether each is an error. */
function results(h) {
  return h.sessionEvents().filter((event) => event.type === "tool/result").map((event) => ({ error: Boolean(event.data?.message?.isError) }));
}

/** A harness whose lead reads, under the step-limit options given. */
function reader(t, options, script, spec = {}) {
  return harness(t, { features: FEATURES, agents: [{ tools: ["read"] }], files: FILES, options: { "step-limit": options }, script, ...spec });
}

test("under prompt, counting requests, request maxSteps and every later one end with the last-step prompt and keep the tools", async (t) => {
  covers(t, "step-limit#prompt-at-limit", "step-limit.stepLimitAction:prompt", "step-limit.stepCounting:requests", "step-limit.maxSteps:typical");
  const h = await reader(t, { maxSteps: 2, stepCounting: "requests", stepLimitAction: "prompt" }, [read("a.txt"), read("b.txt"), read("c.txt"), say("Done.")]);
  await h.send("Read the files.");
  const requests = h.requests();
  assert.notEqual(lastUserText(requests[0]), MAX_STEPS_PROMPT);
  for (const request of requests.slice(1)) {
    assert.equal(lastUserText(request), MAX_STEPS_PROMPT);
    assert.deepEqual(toolNames(request), ["read"]);
  }
  const logged = h.sessionEvents().filter((event) => event.type === "user/message" && JSON.stringify(event.data).includes("MAXIMUM STEPS REACHED"));
  assert.equal(logged.length, 3);
});

test("under prompt, a model that keeps calling tools past the limit keeps running them", async (t) => {
  covers(t, "step-limit#prompt-no-hard-stop", "step-limit.stepLimitAction:prompt");
  const h = await reader(t, { maxSteps: 1, stepCounting: "requests", stepLimitAction: "prompt" }, [read("a.txt"), read("b.txt"), read("c.txt"), say("Done.")]);
  const answer = await h.send("Read the files.");
  assert.equal(answer.reason, "completed");
  assert.equal(answer.text, "Done.");
  assert.deepEqual(results(h), [{ error: false }, { error: false }, { error: false }]);
  assert.equal(h.requests().length, 4);
});

test("under final-pass, the request after the budget keeps the tools with tool_choice none, after the budget notice", async (t) => {
  covers(t, "step-limit#final-pass-tool-choice-none", "step-limit.stepLimitAction:final-pass", "preset:littlewhale");
  const h = await reader(t, { maxSteps: 1 }, [read("a.txt"), say("Alpha.")]);
  const answer = await h.send("Read a.txt.");
  assert.equal(answer.text, "Alpha.");
  const [first, second] = h.requests();
  assert.equal(first.body.tool_choice, undefined);
  assert.equal(second.body.tool_choice, "none");
  assert.deepEqual(toolNames(second), ["read"]);
  const last = toolResults(second).at(-1).text;
  assert.match(last, /alpha/);
  assert.ok(last.endsWith(BUDGET_EXHAUSTED_NUDGE), last);
  assert.equal(h.sessionEvents().filter((event) => event.type === "plugin:littlewhale/step-limit" && event.data.kind === "final-pass").length, 1);
});

test("a final-pass reply that only calls a tool runs nothing, and one more request follows without tools", async (t) => {
  covers(t, "step-limit#final-pass-retry-without-tools");
  const h = await reader(t, { maxSteps: 1 }, [read("a.txt"), read("b.txt"), say("Alpha.")]);
  const answer = await h.send("Read the files.");
  assert.equal(answer.text, "Alpha.");
  const requests = h.requests();
  assert.equal(requests.length, 3);
  assert.deepEqual(toolNames(requests[2]), []);
  assert.ok(toolResults(requests[2]).at(-1).text.startsWith(`Error: ${FINAL_ANSWER_RETRY_NUDGE}`));
  assert.deepEqual(results(h), [{ error: false }, { error: true }]);
});

test("a reply to the retry that still calls a tool is not run, and the turn ends with tool-limit-no-answer", async (t) => {
  covers(t, "step-limit#final-pass-no-answer");
  const h = await reader(t, { maxSteps: 1 }, [read("a.txt"), read("b.txt"), read("c.txt"), say("Never asked.")]);
  const answer = await h.send("Read the files.");
  assert.equal(answer.reason, "tool-limit-no-answer");
  assert.equal(answer.text, FINAL_ANSWER_TOOL_LIMIT_MESSAGE);
  assert.equal(answer.error, false);
  assert.equal(h.requests().length, 3);
  assert.deepEqual(results(h), [{ error: false }, { error: true }, { error: true }]);
  assert.equal(h.node.status, "idle");
});

test("counting tool rounds, a step whose calls were all refused does not use up a step", async (t) => {
  covers(t, "step-limit#no-op-steps-not-counted", "step-limit.stepCounting:tool-rounds");
  const h = await reader(t, { maxSteps: 2, stepCounting: "tool-rounds" }, [call("read", { file_path: "/etc/hosts" }), read("a.txt"), read("b.txt"), say("Done.")], {
    // The environment feature refuses the read outside the folder.
    features: [...FEATURES, "environment"],
  });
  await h.send("Read the files.");
  const requests = h.requests();
  assert.equal(requests.length, 4);
  assert.deepEqual(requests.map((request) => request.body.tool_choice ?? null), [null, null, null, "none"]);
  const [record] = h.sessionEvents().filter((event) => event.type === "plugin:littlewhale/step-limit");
  assert.deepEqual([record.data.step, record.data.counted], [4, 2]);
});

test("with maxSteps 0 counted in tool rounds, the first request carries no tools", async (t) => {
  covers(t, "step-limit#zero-tools-off", "step-limit.maxSteps:min");
  const h = await reader(t, { maxSteps: 0 }, [say("No tools needed.")]);
  const answer = await h.send("Hello.");
  assert.equal(answer.text, "No tools needed.");
  assert.deepEqual(toolNames(h.requests()[0]), []);
});

test("the largest limit is accepted and a turn with tools runs without a final pass", async (t) => {
  covers(t, "step-limit.maxSteps:max");
  const h = await reader(t, { maxSteps: 10000 }, [read("a.txt"), say("Done.")]);
  const answer = await h.send("Read a.txt.");
  assert.equal(answer.reason, "completed");
  assert.ok(h.requests().every((request) => request.body.tool_choice === undefined));
});

test("with no limit, a long turn of tool calls never meets a final pass", async (t) => {
  covers(t, "step-limit.maxSteps:unlimited");
  const h = await reader(t, { maxSteps: null }, [read("a.txt"), read("b.txt"), read("c.txt"), read("d.txt"), read("e.txt"), say("Done.")]);
  const answer = await h.send("Read the files.");
  assert.equal(answer.text, "Done.");
  assert.equal(results(h).filter((result) => !result.error).length, 5);
  assert.ok(h.requests().every((request) => request.body.tool_choice === undefined && toolNames(request).length === 1));
});
