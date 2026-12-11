// The cost-accounting feature through the public API, on the scripted model: the token split of a provider's usage,
// the provider's own cost, a model's price, an unpriced model, a request nobody reported, tokens without cost, and a
// subagent's cost carried to its parent or not.
import assert from "node:assert/strict";
import { call, covers, harness, say, test } from "../../../testing/index.mjs";

const RECORD = "plugin:littlewhale/cost-accounting";

/** The request records of one session (the lead's by default). */
const requests = (h, session) => h.sessionEvents(session).filter((event) => event.type === RECORD && event.data.kind === "request").map((event) => event.data);

/** A harness of one lead whose model is `model`, answering `script`, with the feature's options. */
const lead = (t, { options = {}, model = {}, script, features = ["cost-accounting"] }) =>
  harness(t, {
    features,
    agents: [{ models: [{ providerId: "scripted", modelId: "lead", ...model }] }],
    options: { "cost-accounting": options },
    script,
  });

test("a request reporting 1000 prompt tokens, 600 from the cache, records 400 input tokens and 600 cache reads", async (t) => {
  covers(t, "cost-accounting#cache-split", "cost-accounting.costAccounting:tokens-and-price");
  const h = await lead(t, { options: { costAccounting: "tokens-and-price" }, script: [say("Hi.", { usage: { prompt_tokens: 1000, completion_tokens: 5, prompt_tokens_details: { cached_tokens: 600 } } })] });
  const answer = await h.send("Hello.");
  const [record] = requests(h);
  assert.deepEqual(record.tokens, { input: 400, cacheRead: 600, cacheWrite: 0, output: 5, reasoning: 0 });
  assert.equal(record.counted, "provider");
  assert.deepEqual(answer.cost.tokens, record.tokens);
  assert.equal(answer.cost.requests, 1);
  // The record is written before the answer it counts.
  const events = h.sessionEvents();
  assert.ok(events.findIndex((event) => event.type === RECORD) < events.findIndex((event) => event.type === "assistant/message"));
});

test("a cost the provider reports is recorded as it is, over the model's price", async (t) => {
  covers(t, "cost-accounting#provider-cost");
  const h = await lead(t, { model: { price: { input: 100, output: 100 } }, script: [say("Hi.", { usage: { prompt_tokens: 10, completion_tokens: 2, cost: 0.0123 } })] });
  const answer = await h.send("Hello.");
  const [record] = requests(h);
  assert.equal(record.cost, 0.0123);
  assert.equal(record.costFrom, "provider");
  assert.equal(answer.cost.cost, 0.0123);
});

test("a model priced 1 dollar in and 2 out per million tokens that reads a million and writes none costs 1 dollar", async (t) => {
  covers(t, "cost-accounting#price-cost");
  const h = await lead(t, { model: { price: { input: 1, output: 2 } }, script: [say("", { usage: { prompt_tokens: 1_000_000, completion_tokens: 0 } })] });
  const answer = await h.send("Hello.");
  const [record] = requests(h);
  assert.equal(record.cost, 1);
  assert.equal(record.costFrom, "definition");
  assert.equal(answer.cost.cost, 1);
  assert.deepEqual(answer.cost.unpriced, []);
});

test("a model with no price costs 0 and is named as unpriced", async (t) => {
  covers(t, "cost-accounting#unpriced");
  const h = await lead(t, { script: [say("Hi.", { usage: { prompt_tokens: 50, completion_tokens: 3 } })] });
  const answer = await h.send("Hello.");
  const [record] = requests(h);
  assert.equal(record.cost, 0);
  assert.equal(record.costFrom, "unpriced");
  assert.equal(answer.cost.cost, 0);
  assert.deepEqual(answer.cost.unpriced, [`${record.provider}/lead`]);
});

test("a request the provider reports no usage for is counted by the token budget's estimate, and says so", async (t) => {
  covers(t, "cost-accounting#unreported");
  const h = await lead(t, { features: ["cost-accounting", "token-budget"], script: [say("A short answer.", { usage: false })] });
  const answer = await h.send("Hello there.");
  const [record] = requests(h);
  assert.equal(record.counted, "estimate");
  assert.ok(record.tokens.input > 0);
  assert.ok(record.tokens.output > 0);
  assert.equal(answer.cost.estimated, 1);
});

test("with tokens only, a request records its tokens and no cost", async (t) => {
  covers(t, "cost-accounting.costAccounting:tokens");
  const h = await lead(t, { options: { costAccounting: "tokens" }, model: { price: { input: 1 } }, script: [say("Hi.", { usage: { prompt_tokens: 20, completion_tokens: 2, cost: 5 } })] });
  const answer = await h.send("Hello.");
  const [record] = requests(h);
  assert.equal(record.cost, null);
  assert.deepEqual([record.tokens.input, record.tokens.output], [20, 2]);
  assert.equal(answer.cost.cost, null);
  assert.equal(answer.cost.tokens.input, 20);
});

/** A lead that launches the coder once, each model priced at a dollar per million input tokens. */
const delegating = (t, childCostToParent) =>
  harness(t, {
    features: ["cost-accounting", "agent-definition", "subagents", "agent-messaging"],
    agents: [
      { tools: ["subagent"], models: [{ providerId: "scripted", modelId: "lead", price: { input: 1 } }] },
      { id: "coder", toolDescription: "Fixes bugs.", models: [{ providerId: "scripted", modelId: "coder", price: { input: 1 } }] },
    ],
    swarm: { subagents: { enabled: true, agentIds: ["coder"], parallel: 1, serial: 4, stopOthers: false } },
    options: { "cost-accounting": { childCostToParent } },
    script: {
      lead: [
        call("subagent", { description: "fix the bug", prompt: "Fix it.", agent: "coder" }, { usage: { prompt_tokens: 100_000, completion_tokens: 0 } }),
        say("Done.", { usage: { prompt_tokens: 100_000, completion_tokens: 0 } }),
      ],
      coder: [say("Fixed.", { usage: { prompt_tokens: 300_000, completion_tokens: 0 } })],
    },
  });

test("a subagent's cost is added once to its parent's turn and to the node's total", async (t) => {
  covers(t, "cost-accounting#child-once", "cost-accounting.childCostToParent:on");
  const h = await delegating(t, true);
  const answer = await h.send("Get the bug fixed.");
  assert.equal(answer.cost.own.cost, 0.2);
  assert.equal(answer.cost.cost, 0.5);
  assert.equal(Object.keys(answer.cost.children).length, 1);
  const carried = h.sessionEvents().filter((event) => event.type === RECORD && event.data.kind === "child");
  assert.equal(carried.length, 1);
  const { node } = await h.node.command("cost");
  assert.equal(node.cost, 0.5);
  assert.equal(node.requests, 3);
});

test("without childCostToParent, the parent's turn leaves the subagent's cost out and the node's total keeps it", async (t) => {
  covers(t, "cost-accounting.childCostToParent:off");
  const h = await delegating(t, false);
  const answer = await h.send("Get the bug fixed.");
  assert.equal(answer.cost.cost, 0.2);
  assert.deepEqual(answer.cost.children, {});
  const { node } = await h.node.command("cost");
  assert.equal(node.cost, 0.5);
});
