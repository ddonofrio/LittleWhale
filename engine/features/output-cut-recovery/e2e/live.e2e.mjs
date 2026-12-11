// A cut answer on a live small model: with a reply limit far below what the answer needs, the answer is
// continued until it ends. Runs with LITTLEWHALE_E2E=live or all, and is skipped without an OpenRouter key.
import assert from "node:assert/strict";
import { covers, liveHarness, liveTest } from "../../../testing/index.mjs";

liveTest("a live small model with a tiny reply limit is continued to the end of a long answer", async (t, live) => {
  covers(t, "output-cut-recovery#live-continued");
  const h = await liveHarness(
    t,
    {
      features: ["output-token-cap", "output-cut-recovery"],
      options: { "output-token-cap": { maxOutputTokens: 256 }, "output-cut-recovery": { lengthContinuations: 10, answerContinuation: "message" } },
    },
    live,
  );
  const answer = await h.send("Write the numbers from 1 to 150 in words (one, two, three, ...), separated by commas. Write nothing else.");
  assert.equal(answer.reason, "completed", answer.text);
  assert.match(answer.text, /one hundred (and )?fifty/i);
  const continued = h.sessionEvents().filter((event) => event.type === "plugin:littlewhale/output-cut-recovery" && event.data.kind === "continued");
  assert.ok(continued.length >= 1, "the answer was never cut, so nothing was continued");
});
