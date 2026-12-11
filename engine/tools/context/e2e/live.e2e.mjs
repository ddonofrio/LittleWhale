// The context family on a live small model: asked in plain words, the model reads its context information and
// schedules a compaction. Runs with LITTLEWHALE_E2E=live or all, and is skipped without an OpenRouter key.
import assert from "node:assert/strict";
import { covers, liveHarness, liveTest } from "../../../testing/index.mjs";
import { contextOptions } from "../../../features/compaction-strategy/e2e/helpers.mjs";
import { SCHEDULED_TEXT } from "../texts.mjs";

/** The features this file's harnesses mount: an end-to-end test runs exactly the features it names. */
const FEATURES = ["token-budget", "compaction-triggers", "compaction-strategy", "rolling-drop"];

liveTest("a live small model reads its context information and schedules a compaction", async (t, live) => {
  covers(t, "tool.get_context_info:live", "tool.compact:live");
  const h = await liveHarness(
    t,
    {
      features: FEATURES,
      agents: [{ tools: ["get_context_info", "compact"], prompt: "You manage your own context with your tools.", models: [{ providerId: "openrouter", modelId: live.model, contextWindow: 32000, maxOutput: 2048 }] }],
      options: contextOptions({ "compaction-strategy": { compactionStrategy: "rolling" } }, FEATURES),
    },
    live,
  );
  const answer = await h.send("Call get_context_info and tell me your context window limit. Then call compact. Then say done.");
  assert.equal(answer.error, false, answer.text);
  const results = h.sessionEvents().filter((event) => event.type === "tool/result").map((event) => event.data.message.content.map((part) => part.text ?? "").join(""));
  const named = (name) => h.sessionEvents().filter((event) => event.type === "tool/call" && event.data.name === name);
  assert.ok(named("get_context_info").length > 0 && named("compact").length > 0, "the model called both tools");
  assert.ok(results.some((text) => text.startsWith("{") && JSON.parse(text).contextLimit === 32000));
  assert.ok(results.includes(SCHEDULED_TEXT));
});
