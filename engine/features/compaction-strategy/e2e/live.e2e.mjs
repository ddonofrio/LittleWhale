// Each compaction strategy on a live small model with a small window: the conversation grows past the threshold,
// the strategy compacts it, and the agent keeps answering. The summary, the checkpoint's carried-forward block, and
// middle-out's kept first turn keep the first instruction. Runs with LITTLEWHALE_E2E=live or all, and is skipped
// without an OpenRouter key.
import assert from "node:assert/strict";
import { covers, liveHarness, liveTest } from "../../../testing/index.mjs";
import { contextOptions, recordsOf } from "./helpers.mjs";

/** The window the live agent's definition declares: small, so that a few turns fill it. */
const WINDOW = 16000;

/** A background text of about `tokens` tokens in plain words. */
const background = (tokens) => {
  const sentence = "The harbour office logs every vessel that arrives, its cargo, its crew, and the hour it docked. ";
  return sentence.repeat(Math.ceil((tokens * 4) / sentence.length));
};

/** The features of one strategy's live harness. */
const featuresOf = (strategy) => ["token-budget", "compaction-triggers", "compaction-strategy", ...({ summary: ["summary-compaction", "verbatim-tail"], rolling: ["rolling-drop"], checkpoint: ["checkpoint-reset", "rolling-drop"], middleOut: [] }[strategy])];

for (const strategy of ["summary", "rolling", "checkpoint", "middleOut"]) {
  liveTest(`a live small model keeps answering across a ${strategy} compaction`, async (t, live) => {
    covers(t, "compaction-strategy#live-keeps-working");
    const features = featuresOf(strategy);
    const h = await liveHarness(
      t,
      {
        features,
        agents: [{ prompt: "You are a terse assistant. Answer in one short sentence.", models: [{ providerId: "openrouter", modelId: live.model, contextWindow: WINDOW, maxOutput: 4096 }] }],
        options: contextOptions({ "compaction-strategy": { compactionStrategy: strategy }, "compaction-triggers": { thresholdPercent: 50 }, "summary-compaction": { summaryChunking: "fold", summaryFailure: "error", summaryMaxTokens: 4096 } }, features),
      },
      live,
    );
    const first = await h.send("Remember this code word for later: PELICAN. Reply with OK.");
    assert.equal(first.error, false, first.text);
    for (let index = 1; index <= 3; index += 1) {
      const answer = await h.send(`Background note ${index}; reply only with OK.\n\n${background(3000)}`);
      assert.equal(answer.error, false, answer.text);
    }
    const compacted = recordsOf(h, "compaction-strategy").filter((record) => record.changed);
    assert.ok(compacted.length > 0, "a compaction ran");
    assert.ok(compacted.every((record) => record.strategy === strategy));
    const last = await h.send("What was the code word I gave you at the start? Answer with the word only, or say you do not know.");
    assert.equal(last.error, false, last.text);
    if (strategy !== "rolling") assert.match(last.text, /pelican/i);
  });
}
