// Structured output on a live small model: asked a question under a schema, it reports JSON that fits.
// Runs with LITTLEWHALE_E2E=live or all, and is skipped without an OpenRouter key.
import assert from "node:assert/strict";
import { covers, liveHarness, liveTest } from "../../../testing/index.mjs";

const SCHEMA = {
  type: "object",
  properties: { city: { type: "string" }, country: { type: "string" }, population_millions: { type: "number" } },
  required: ["city", "country", "population_millions"],
  additionalProperties: false,
};

liveTest("a live small model asked for JSON under a schema returns JSON that fits it", async (t, live) => {
  covers(t, "structured-output#live-json");
  const h = await liveHarness(
    t,
    {
      features: ["structured-output"],
      options: { "structured-output": { schema: JSON.stringify(SCHEMA), structuredOutputMode: "tool", structuredOutputRetries: 2 } },
    },
    live,
  );
  const answer = await h.send("What is the capital of France, and roughly how many million people live there?");
  assert.equal(answer.reason, "completed", answer.text);
  const value = JSON.parse(answer.text);
  assert.deepEqual(Object.keys(value).sort(), ["city", "country", "population_millions"]);
  assert.match(value.city, /paris/i);
  assert.equal(typeof value.population_millions, "number");
});
