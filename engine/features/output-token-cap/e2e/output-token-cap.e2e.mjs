// The output-token-cap feature through the public API, on the scripted model: the max_tokens each request carries
// on the wire, from the option, the model's declared output limit, and the room the prompt leaves in the window.
import assert from "node:assert/strict";
import { covers, harness, say, test } from "../../../testing/index.mjs";

/** The features this file's harnesses mount: an end-to-end test runs exactly the features it names. */
const FEATURES = ["output-token-cap"];

/** A lead whose model declares `contextWindow` and `maxOutput`, with the option at `maxOutputTokens`, answering once. */
function capped(t, { maxOutputTokens, contextWindow = 32000, maxOutput = 16000, features = FEATURES, providerKind = "custom", options = {} }) {
  return harness(t, {
    providerKind,
    features,
    agents: [{ models: [{ providerId: "scripted", modelId: "lead", contextWindow, maxOutput }] }],
    options: { "output-token-cap": { maxOutputTokens }, ...options },
    script: [say("Done.")],
  });
}

/** The reply limit the first request carried on the wire. */
const sentCap = (h) => {
  const body = h.requests()[0].body;
  return body.max_tokens ?? body.max_completion_tokens;
};

test("a cap below the model's limit and the room is what every request carries, in place of the adapter's", async (t) => {
  covers(t, "output-token-cap#option-caps", "output-token-cap.maxOutputTokens:typical");
  const h = await capped(t, { maxOutputTokens: 1000 });
  const answer = await h.send("Hello.");
  assert.equal(answer.reason, "completed");
  assert.equal(sentCap(h), 1000);
});

test("the smallest cap is enforced", async (t) => {
  covers(t, "output-token-cap.maxOutputTokens:min");
  const h = await capped(t, { maxOutputTokens: 256 });
  await h.send("Hello.");
  assert.equal(sentCap(h), 256);
});

test("the largest cap is accepted and the model's own limit then caps the reply", async (t) => {
  covers(t, "output-token-cap.maxOutputTokens:max");
  const h = await capped(t, { maxOutputTokens: 1000000 });
  const answer = await h.send("Hello.");
  assert.equal(answer.error, false);
  assert.equal(sentCap(h), 16000);
});

test("a model whose output limit is below the option is capped at its limit", async (t) => {
  covers(t, "output-token-cap#model-limit-lower");
  const h = await capped(t, { maxOutputTokens: 8192, maxOutput: 2048 });
  await h.send("Hello.");
  assert.equal(sentCap(h), 2048);
});

/** The names a request may carry a reply's or a thought's limit under. */
const LIMIT_FIELDS = ["max_tokens", "max_completion_tokens", "max_output_tokens", "thinking_budget_tokens"];

test("with no limit chosen, a request to a server of the user's own carries no limit of any name, whatever the model declares", async (t) => {
  covers(t, "output-token-cap#no-limit-sends-none", "output-token-cap.maxOutputTokens:unlimited");
  for (const features of [FEATURES, ["output-token-cap", "token-budget", "reasoning"]]) {
    const h = await capped(t, { maxOutputTokens: null, maxOutput: 3000, features, options: features.includes("reasoning") ? { reasoning: { windowThinkingBudget: false } } : {} });
    const answer = await h.send("Hello.");
    assert.equal(answer.reason, "completed");
    const { body } = h.requests()[0];
    assert.deepEqual(LIMIT_FIELDS.filter((field) => field in body), []);
  }
});

test("with no limit chosen, a model of a catalog provider is sent the limit its maker publishes", async (t) => {
  covers(t, "output-token-cap#model-limit-choice");
  const h = await capped(t, { maxOutputTokens: null, maxOutput: 3000, providerKind: "openrouter" });
  await h.send("Hello.");
  assert.equal(sentCap(h), 3000);
});

test("a prompt that leaves less room in the window than the cap caps the reply at that room", async (t) => {
  covers(t, "output-token-cap#room-lower");
  const h = await capped(t, { maxOutputTokens: 8192, contextWindow: 8192, maxOutput: 8192 });
  await h.send(`Read this: ${"word ".repeat(4000)}`);
  const cap = sentCap(h);
  // The prompt holds at least 20,000 characters, about 5,000 tokens: the room is below 3,200.
  assert.ok(cap > 0 && cap < 3200, `max_tokens was ${cap}`);
});

test("with the token budget mounted, the room is the window less the budget's measurement of the request", async (t) => {
  covers(t, "output-token-cap#room-lower");
  const h = await capped(t, { maxOutputTokens: 8192, contextWindow: 8192, maxOutput: 8192, features: ["output-token-cap", "token-budget"] });
  await h.send(`Read this: ${"word ".repeat(4000)}`);
  const measured = h.sessionEvents().find((event) => event.type === "plugin:littlewhale/token-budget" && event.data.kind === "request").data;
  assert.equal(sentCap(h), 8192 - measured.measured);
});
