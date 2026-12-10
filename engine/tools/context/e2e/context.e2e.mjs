// The context family through the public API: get_context_info reports the agent's context from the token budget,
// with no limit for a model that declares no window; compact schedules one compaction for when the turn ends, a
// second call of the same step schedules nothing more, and without compaction it is refused.
import assert from "node:assert/strict";
import { call, calls, covers, harness, say, test, toolResults } from "../../../testing/index.mjs";
import { SCRIPTED } from "../../../testing/harness.mjs";
import { CORE, contextOptions, long, recordsOf, smallAgent, userTexts } from "../../../features/compaction-strategy/e2e/helpers.mjs";
import { ALREADY_SCHEDULED_TEXT, SCHEDULED_TEXT, UNAVAILABLE_TEXT } from "../texts.mjs";

/** The features a scheduled compaction needs. */
const FEATURES = [...CORE, "rolling-drop"];
const options = () => contextOptions({ "compaction-strategy": { compactionStrategy: "rolling" } }, FEATURES);

test("get_context_info returns the session, model, counts, last usage, window, and what remains", async (t) => {
  covers(t, "tool.get_context_info:valid");
  const h = await harness(t, {
    features: ["token-budget"],
    agents: [{ tools: ["get_context_info"], models: [{ providerId: SCRIPTED.provider, modelId: "lead", contextWindow: 8000, maxOutput: 1000 }] }],
    options: { "token-budget": { tokenEstimator: "plain", reserveMaxTokens: null, reserveMaxPercent: 25, assumedContextWindow: null } },
    script: [say("Hello.", { usage: { prompt_tokens: 300, completion_tokens: 20 } }), call("get_context_info", {}, { usage: { prompt_tokens: 400, completion_tokens: 30 } }), say("Done.")],
  });
  await h.send("Hi.");
  await h.send("How full is your context?");
  const info = JSON.parse(toolResults(h.requests().at(-1)).at(-1).text);
  assert.equal(info.sessionID, h.node.session);
  assert.equal(info.model, "lw-scripted/lead");
  assert.ok(info.messages >= 4 && info.parts >= info.messages);
  assert.equal(info.contextLimit, 8000);
  assert.equal(info.contextTokens, 430);
  assert.equal(info.contextRemaining, 8000 - 430);
  assert.ok(!Number.isNaN(Date.parse(info.time)));
});

test("for a model that declares no window, the limit and what remains are null", async (t) => {
  covers(t, "tool.get_context_info:boundary");
  const h = await harness(t, {
    features: ["token-budget"],
    agents: [{ tools: ["get_context_info"], models: [{ providerId: SCRIPTED.provider, modelId: "lead", maxOutput: 1000 }] }],
    options: { "token-budget": { tokenEstimator: "plain", reserveMaxTokens: null, reserveMaxPercent: 25, assumedContextWindow: null } },
    script: [call("get_context_info"), say("Done.")],
  });
  await h.send("How full is your context?");
  const info = JSON.parse(toolResults(h.requests().at(-1)).at(-1).text);
  assert.equal(info.contextLimit, null);
  assert.equal(info.contextRemaining, null);
});

test("compact schedules one compaction, which runs when the turn ends", async (t) => {
  covers(t, "tool.compact:valid");
  const h = await harness(t, {
    features: FEATURES,
    agents: [smallAgent({ contextWindow: 8000, tools: ["compact"] })],
    options: options(),
    script: [say("One."), say("Two."), call("compact"), say("Compacting."), say("After.")],
  });
  await h.send(long("first", 400));
  await h.send(long("second", 400));
  await h.send("Compact your context.");
  assert.equal(toolResults(h.requests()[3]).at(-1).text, SCHEDULED_TEXT);
  if (!recordsOf(h, "compaction-strategy").length) await h.next("session", (event) => event.event.type === "plugin:littlewhale/compaction-strategy");
  const [record] = recordsOf(h, "compaction-strategy");
  assert.equal(record.reason, "manual");
  assert.equal(record.changed, true);
  const types = h.sessionEvents().map((event) => event.type);
  assert.ok(types.indexOf("compaction/start") > types.lastIndexOf("turn/end"), "the compaction ran after the turn");
  await h.send("And now?");
  assert.ok(!userTexts(h.requests().at(-1)).some((text) => text.startsWith("first")));
});

test("a second compact call before the turn ends schedules nothing more", async (t) => {
  covers(t, "tool.compact:boundary");
  const h = await harness(t, {
    features: FEATURES,
    agents: [smallAgent({ contextWindow: 8000, tools: ["compact"] })],
    options: options(),
    script: [say("One."), calls([{ name: "compact" }, { name: "compact" }]), say("Done.")],
  });
  await h.send(long("first", 400));
  await h.send("Compact twice.");
  const results = toolResults(h.requests().at(-1)).map((result) => result.text);
  assert.deepEqual(results.slice(-2), [SCHEDULED_TEXT, ALREADY_SCHEDULED_TEXT]);
  if (!recordsOf(h, "compaction-strategy").length) await h.next("session", (event) => event.event.type === "plugin:littlewhale/compaction-strategy");
  assert.equal(recordsOf(h, "compaction-strategy").length, 1);
});

test("without compaction in the harness, compact is refused", async (t) => {
  covers(t, "tool.compact:failure");
  const h = await harness(t, { agents: [{ tools: ["compact"] }], script: [call("compact"), say("Could not.")] });
  await h.send("Compact your context.");
  assert.match(toolResults(h.requests().at(-1)).at(-1).text, new RegExp(UNAVAILABLE_TEXT.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
});
