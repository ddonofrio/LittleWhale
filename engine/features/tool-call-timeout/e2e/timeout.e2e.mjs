// The tool-call-timeout feature through the public API, with a test family whose tools sleep on demand: a call past
// the harness's limit (its smallest, a typical, and its largest value), a tool whose own limit is shorter, no limit,
// and a call the user stops.
import assert from "node:assert/strict";
import { call, covers, harness, say, test, toolResults } from "../../../testing/index.mjs";
import { SHORT_NAP_MS } from "./fixture-plugin.mjs";

/** The features this file's harnesses mount: an end-to-end test runs exactly the features it names. */
const FEATURES = ["tool-call-timeout"];

/** A family of the two sleeping tools, mounted from fixture-plugin.mjs. */
const naps = {
  id: "naps",
  title: "Naps",
  tools: [{ id: "nap", classes: [] }, { id: "short_nap", classes: [] }],
  compile: ({ tools }) => ({
    preset: [{ id: "nap-fixture", name: new URL("./fixture-plugin.mjs", import.meta.url).href }],
    surface: Object.fromEntries(tools.map((id) => [id, { from: id }])),
  }),
};

/** A harness whose lead naps once with `args` under `toolTimeout` seconds, then answers. */
function napping(t, { tool = "nap", ms, toolTimeout, script }) {
  return harness(t, {
    features: FEATURES,
    families: [naps],
    agents: [{ tools: ["nap", "short_nap"] }],
    options: { "tool-call-timeout": { toolTimeout } },
    script: script ?? [call(tool, { ms }), say("Done.")],
  });
}

/** The text of the tool result the model got in its second request. */
const napResult = (h) => toolResults(h.requests()[1]).at(-1).text;

test("a call past the smallest limit is stopped after one second with TOOL_TIMEOUT, and the turn goes on", async (t) => {
  covers(t, "tool-call-timeout.toolTimeout:min", "tool-call-timeout#times-out");
  const h = await napping(t, { ms: 20_000, toolTimeout: 1 });
  const started = Date.now();
  const answer = await h.send("Nap.");
  assert.ok(Date.now() - started < 10_000);
  assert.equal(napResult(h), "Error: tool call timed out after 1000ms");
  const result = h.lastToolResult();
  assert.equal(result.error, true);
  assert.equal(result.data.error.code, "TOOL_TIMEOUT");
  assert.equal(answer.text, "Done.");
  assert.equal(answer.reason, "completed");
});

test("a call past a typical limit is stopped at it, and a call within it returns", async (t) => {
  covers(t, "tool-call-timeout.toolTimeout:typical", "tool-call-timeout#times-out");
  const h = await napping(t, { toolTimeout: 2, script: [call("nap", { ms: 300 }), call("nap", { ms: 20_000 }), say("Done.")] });
  await h.send("Nap twice.");
  const [, afterShort, afterLong] = h.requests();
  assert.equal(toolResults(afterShort).at(-1).text, "Slept 300 ms.");
  assert.equal(toolResults(afterLong).at(-1).text, "Error: tool call timed out after 2000ms");
});

test("the largest limit is accepted, and a call well within it returns", async (t) => {
  covers(t, "tool-call-timeout.toolTimeout:max");
  const h = await napping(t, { ms: 50, toolTimeout: 86400 });
  await h.send("Nap.");
  assert.equal(napResult(h), "Slept 50 ms.");
});

test("a tool whose own limit is shorter times out at its own limit", async (t) => {
  covers(t, "tool-call-timeout#tool-limit-applies");
  const h = await napping(t, { tool: "short_nap", ms: 20_000, toolTimeout: 300 });
  await h.send("Nap.");
  assert.equal(napResult(h), `Error: tool call timed out after ${SHORT_NAP_MS}ms`);
});

test("with no limit, a tool without its own runs until it returns", async (t) => {
  covers(t, "tool-call-timeout.toolTimeout:unlimited", "tool-call-timeout#no-limit-runs-on", "preset:deepseek");
  const h = await harness(t, { features: FEATURES, families: [naps], preset: "deepseek", agents: [{ tools: ["nap"] }], script: [call("nap", { ms: 1500 }), say("Done.")] });
  await h.send("Nap.");
  assert.equal(napResult(h), "Slept 1500 ms.");
});

test("a call the user stops before its limit ends as aborted, not as timed out", async (t) => {
  covers(t, "tool-call-timeout#cancel-is-aborted");
  const h = await napping(t, { ms: 20_000, toolTimeout: 10 });
  const answered = h.send("Nap.");
  await h.next("session", (event) => event.event.type === "tool/call");
  await new Promise((resolve) => setTimeout(resolve, 200));
  assert.equal(await h.node.stop("lead"), true);
  const answer = await answered;
  assert.equal(answer.reason, "stopped");
  const result = h.lastToolResult();
  assert.equal(result.error, true);
  assert.equal(result.data.error.code, "ABORTED");
  assert.doesNotMatch(result.text, /timed out/);
});
