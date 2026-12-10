// The token-budget feature through the public API: the measurement recorded for every request, its anchor on the
// provider's usage, each estimator, the reserve and budget, an image's price, and an unknown window.
import assert from "node:assert/strict";
import { call, covers, harness, say, test } from "../../../testing/index.mjs";
import { SCRIPTED } from "../../../testing/harness.mjs";
import { recordsOf } from "../../compaction-strategy/e2e/helpers.mjs";

/** The features this file's harnesses mount: an end-to-end test runs exactly the features it names. */
const FEATURES = ["token-budget"];

/** The token-budget options a test starts from. */
const BASE = { tokenEstimator: "plain", reserveMaxTokens: null, reserveMaxPercent: 25, assumedContextWindow: null };

/** The request records of a session, in order. */
const requests = (h, session) => recordsOf(h, "token-budget", session).filter((record) => record.kind === "request");

/** One agent with a model of the given limits; `contextWindow: null` declares none. */
const agent = ({ contextWindow = 8192, maxOutput = 8192 } = {}) => ({ models: [{ providerId: SCRIPTED.provider, modelId: "lead", ...(contextWindow === null ? {} : { contextWindow }), maxOutput }] });

/** The measurement of the first request after one message, under some options. */
async function firstMeasure(t, message, own = {}, limits = {}) {
  const h = await harness(t, { features: FEATURES, agents: [agent(limits)], options: { "token-budget": { ...BASE, ...own } }, script: [say("Done.")] });
  await h.send(message);
  return { h, record: requests(h)[0] };
}

test("every request records its window, reserve, budget, and measurement, anchored on the usage of the request before", async (t) => {
  covers(t, "token-budget#request-recorded", "token-budget#anchored-on-usage", "token-budget#reserve-and-budget", "token-budget.reserveMaxPercent:typical", "token-budget.reserveMaxTokens:unlimited");
  const h = await harness(t, {
    features: FEATURES,
    agents: [agent()],
    options: { "token-budget": BASE },
    script: [say("First.", { usage: { prompt_tokens: 500, completion_tokens: 20 } }), say("Second.")],
  });
  await h.send("Hello.");
  await h.send("a".repeat(400));
  const [first, second] = requests(h);
  assert.deepEqual({ window: first.window, reserve: first.reserve, budget: first.budget, anchor: first.anchor }, { window: 8192, reserve: 2048, budget: 6144, anchor: "estimate" });
  assert.equal(second.anchor, "usage");
  // The usage of the first request (prompt and answer), plus the new user message: 400 characters, 100 + 8.
  assert.equal(second.measured, 520 + 108);
});

test("plain prices characters four to a token, dense prices CJK one a token, padded adds 30%", async (t) => {
  covers(t, "token-budget#estimators-price", "token-budget.tokenEstimator:plain", "token-budget.tokenEstimator:dense", "token-budget.tokenEstimator:padded");
  const ascii = "abc ".repeat(100);
  const cjk = "中".repeat(400);
  const plainAscii = (await firstMeasure(t, ascii)).record.measured;
  const plainCjk = (await firstMeasure(t, cjk)).record.measured;
  assert.equal(plainCjk, plainAscii, "plain counts characters, whatever they are");
  const denseAscii = (await firstMeasure(t, ascii, { tokenEstimator: "dense" })).record.measured;
  const denseCjk = (await firstMeasure(t, cjk, { tokenEstimator: "dense" })).record.measured;
  assert.equal(denseCjk - denseAscii, 400 - 100);
  const paddedShort = (await firstMeasure(t, ascii, { tokenEstimator: "padded" })).record.measured;
  const paddedLong = (await firstMeasure(t, "abc ".repeat(200), { tokenEstimator: "padded" })).record.measured;
  assert.equal(paddedLong - paddedShort, Math.ceil(208 * 1.3) - Math.ceil(108 * 1.3));
});

test("a request to another model is measured by a full estimate", async (t) => {
  covers(t, "token-budget#route-change-drops-anchor");
  const models = [{ providerId: SCRIPTED.provider, modelId: "lead", contextWindow: 8192, maxOutput: 8192 }, { providerId: SCRIPTED.provider, modelId: "big", contextWindow: 8192, maxOutput: 8192 }];
  const h = await harness(t, {
    features: [...FEATURES, "agent-definition", "subagents", "agent-messaging"],
    agents: [{ tools: ["set_model"], models }, { id: "big" }],
    options: { "token-budget": BASE },
    script: { lead: [say("First.", { usage: { prompt_tokens: 500, completion_tokens: 20 } }), call("set_model", { model: "big" }, { usage: { prompt_tokens: 600, completion_tokens: 20 } })], big: [say("Switched.")] },
  });
  await h.send("Hello.");
  await h.send("Switch.");
  const records = requests(h);
  assert.equal(records[1].anchor, "usage");
  const switched = records.find((record) => record.model === "big");
  assert.ok(switched, "a request went to the other model");
  assert.equal(switched.anchor, "estimate");
});

test("the reply's share is the output limit capped in tokens and in percent, and the budget is the rest", async (t) => {
  covers(t, "token-budget.reserveMaxTokens:typical", "token-budget.reserveMaxTokens:min", "token-budget.reserveMaxTokens:max", "token-budget.reserveMaxPercent:min", "token-budget.reserveMaxPercent:max");
  const capped = (await firstMeasure(t, "Hi.", { reserveMaxTokens: 20000, reserveMaxPercent: 100 }, { contextWindow: 200000, maxOutput: 32000 })).record;
  assert.deepEqual({ reserve: capped.reserve, budget: capped.budget }, { reserve: 20000, budget: 180000 });
  const none = (await firstMeasure(t, "Hi.", { reserveMaxTokens: 0, reserveMaxPercent: 100 })).record;
  assert.deepEqual({ reserve: none.reserve, budget: none.budget }, { reserve: 0, budget: 8192 });
  const big = (await firstMeasure(t, "Hi.", { reserveMaxTokens: 1000000, reserveMaxPercent: 100 }, { contextWindow: 8192, maxOutput: 4096 })).record;
  assert.equal(big.reserve, 4096);
  const zero = (await firstMeasure(t, "Hi.", { reserveMaxPercent: 0 })).record;
  assert.equal(zero.reserve, 0);
  const whole = (await firstMeasure(t, "Hi.", { reserveMaxPercent: 100 })).record;
  assert.deepEqual({ reserve: whole.reserve, budget: whole.budget }, { reserve: 8192, budget: 0 });
});

test("an image the route does not price counts 1024 tokens", async (t) => {
  covers(t, "token-budget#image-price");
  const png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=";
  const without = (await firstMeasure(t, "Look.")).record.measured;
  const { record } = await firstMeasure(t, { text: "Look.", images: [{ data: png, mimeType: "image/png" }] });
  assert.equal(record.measured - without, 1024);
});

test("an agent whose model declares no window is told once, and measured against an assumed window when it has one", async (t) => {
  covers(t, "token-budget#unknown-window", "token-budget.assumedContextWindow:unlimited", "token-budget.assumedContextWindow:typical");
  const { h, record } = await firstMeasure(t, "Hi.", {}, { contextWindow: null });
  await h.send("Again.");
  assert.equal(record.window, null);
  assert.equal(recordsOf(h, "token-budget").filter((item) => item.kind === "window-unknown").length, 1);
  const notices = h.eventsOf("notice").filter((event) => event.feature === "token-budget");
  assert.equal(notices.length, 1);
  assert.match(notices[0].text, /context window/i);
  const assumed = (await firstMeasure(t, "Hi.", { assumedContextWindow: 8192 }, { contextWindow: null })).record;
  assert.deepEqual({ window: assumed.window, budget: assumed.budget }, { window: 8192, budget: 6144 });
});

test("the assumed window takes its smallest and largest values", async (t) => {
  covers(t, "token-budget.assumedContextWindow:min", "token-budget.assumedContextWindow:max");
  const small = (await firstMeasure(t, "Hi.", { assumedContextWindow: 1024 }, { contextWindow: null })).record;
  assert.equal(small.window, 1024);
  const large = (await firstMeasure(t, "Hi.", { assumedContextWindow: 10000000, reserveMaxPercent: 100 }, { contextWindow: null })).record;
  assert.equal(large.window, 10000000);
});

test("an agent's own token-budget options override the harness's", async (t) => {
  covers(t, "token-budget.tokenEstimator:per-agent", "token-budget.reserveMaxTokens:per-agent", "token-budget.reserveMaxPercent:per-agent", "token-budget.assumedContextWindow:per-agent");
  const h = await harness(t, {
    features: FEATURES,
    agents: [agent({ contextWindow: null })],
    options: { "token-budget": BASE },
    agentOptions: { lead: { "token-budget": { tokenEstimator: "padded", reserveMaxTokens: 1000, reserveMaxPercent: 50, assumedContextWindow: 4096 } } },
    script: [say("Done.")],
  });
  await h.send("Hi.");
  const [record] = requests(h);
  assert.deepEqual({ window: record.window, reserve: record.reserve, estimator: record.estimator }, { window: 4096, reserve: 1000, estimator: "padded" });
});
