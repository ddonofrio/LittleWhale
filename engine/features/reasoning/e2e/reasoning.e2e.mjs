// The reasoning feature through the public API, on the scripted model: thinking by default, past thoughts, the
// window thinking budget, and thoughts written inline in the answer.
import assert from "node:assert/strict";
import { covers, disconnect, hang, harness, say, test } from "../../../testing/index.mjs";
import { INLINE_NOTE } from "../transforms.mjs";

/** The features this file's harnesses mount: an end-to-end test runs exactly the features it names. */
const FEATURES = ["reasoning", "model-request-retry", "agent-definition"];

const BASE = { thinkingDefault: "provider", preserveThinking: "template", windowThinkingBudget: false, inlineThinkTags: false, thoughtOpenedByTemplate: false };

/** A lead running `modelId`, with the reasoning options over BASE, answered by `answer`. */
function on(t, { modelId = "plain", reasoning = {}, contextWindow = 32768, maxOutput = 4096, answer = say("Done."), more = {} }) {
  return harness(t, {
    features: FEATURES,
    agents: [{ models: [{ providerId: "scripted", modelId, contextWindow, maxOutput }] }],
    options: { reasoning: { ...BASE, ...reasoning } },
    script: [],
    routes: [{ match: (request) => request.model === modelId, respond: answer }],
    ...more,
  });
}
const firstBody = (h) => h.model.requests[0].body;
const kwargs = (h) => firstBody(h).chat_template_kwargs;
/** The reasoning text of the lead's last answer, as its session log holds it. */
const reasoningOf = (h) => {
  const message = h.sessionEvents().findLast((event) => event.type === "assistant/message");
  const blocks = message?.data?.message?.content ?? [];
  return blocks.filter((block) => block.type === "reasoning" || block.type === "thinking").map((block) => block.text ?? block.thinking).join("");
};

test("under Unsloth Studio's rule, a small Qwen3.5 does not think and a large one does", async (t) => {
  covers(t, "reasoning#small-qwen-no-thinking", "reasoning.thinkingDefault:unsloth-families");
  const small = await on(t, { modelId: "qwen3.5-4b", reasoning: { thinkingDefault: "unsloth-families" } });
  await small.send("Hello.");
  assert.deepEqual(kwargs(small), { enable_thinking: false });
  const large = await on(t, { modelId: "qwen3.5-35b-a3b", reasoning: { thinkingDefault: "unsloth-families" } });
  await large.send("Hello.");
  assert.deepEqual(kwargs(large), { enable_thinking: true });
});

test("thinking on or off is sent with every request; the provider's default sends nothing", async (t) => {
  covers(t, "reasoning#fixed-thinking", "reasoning.thinkingDefault:on", "reasoning.thinkingDefault:off", "reasoning.thinkingDefault:provider");
  for (const [choice, expected] of [["on", { enable_thinking: true }], ["off", { enable_thinking: false }], ["provider", undefined]]) {
    const h = await on(t, { reasoning: { thinkingDefault: choice } });
    await h.send("Hello.");
    assert.deepEqual(kwargs(h), expected, choice);
  }
});

test("keeping past thoughts on or off sends preserve_thinking; the template's default sends nothing", async (t) => {
  covers(t, "reasoning#preserve-thinking", "reasoning.preserveThinking:on", "reasoning.preserveThinking:off", "reasoning.preserveThinking:template");
  for (const [choice, expected] of [["on", { preserve_thinking: true }], ["off", { preserve_thinking: false }], ["template", undefined]]) {
    const h = await on(t, { reasoning: { preserveThinking: choice } });
    await h.send("Hello.");
    assert.deepEqual(kwargs(h), expected, choice);
  }
});

test("the window thinking budget leaves the answer a quarter of the room, and is not sent when off", async (t) => {
  covers(t, "reasoning#window-budget", "reasoning.windowThinkingBudget:on", "reasoning.windowThinkingBudget:off");
  const prompt = "word ".repeat(800);
  const h = await on(t, { contextWindow: 8192, maxOutput: 8192, reasoning: { windowThinkingBudget: true } });
  await h.send(prompt);
  const body = firstBody(h);
  const room = Math.min(8192 - Math.ceil(JSON.stringify([body.messages, body.tools ?? []]).length / 4), body.max_completion_tokens ?? body.max_tokens);
  assert.equal(body.thinking_budget_tokens, room - Math.max(Math.floor(room / 4), Math.min(Math.floor(room / 2), 1024)));
  const off = await on(t, { contextWindow: 8192, maxOutput: 8192 });
  await off.send(prompt);
  assert.equal("thinking_budget_tokens" in firstBody(off), false);
});

test("a thought written inline is moved to the reasoning, with a notice; off, the text stays as written", async (t) => {
  covers(t, "reasoning#inline-think-split", "reasoning.inlineThinkTags:on", "reasoning.inlineThinkTags:off", "reasoning.thoughtOpenedByTemplate:off");
  const h = await on(t, { reasoning: { inlineThinkTags: true }, answer: say("<think>Weigh it.</think>The answer.", { chunkSize: 3 }) });
  const answer = await h.send("Hello.");
  assert.equal(answer.text, "The answer.");
  assert.equal(reasoningOf(h), "Weigh it.");
  assert.ok(h.eventsOf("notice").some((event) => event.text === INLINE_NOTE));
  const bare = await on(t, { reasoning: { inlineThinkTags: true }, answer: say("Weigh it.</think>The answer.", { chunkSize: 4 }) });
  assert.equal((await bare.send("Hello.")).text, "Weigh it.</think>The answer.");
  const off = await on(t, { answer: say("<think>Weigh it.</think>The answer.") });
  assert.equal((await off.send("Hello.")).text, "<think>Weigh it.</think>The answer.");
});

test("with the split on, an answer streams while the model writes it, and a break after text counts as output", async (t) => {
  covers(t, "reasoning#inline-streams-live");
  const live = await on(t, { reasoning: { inlineThinkTags: true }, answer: hang({ afterChunks: 2, from: say("Hello there, friend.", { chunkSize: 3 }) }) });
  const sent = live.send("Hello.");
  const event = await live.next("stream", (item) => item.kind === "text" && item.text.length > 0);
  assert.equal("Hello there, friend.".startsWith(event.text), true);
  await live.node.stop("lead");
  await sent;
  const broken = await on(t, {
    reasoning: { inlineThinkTags: true },
    answer: disconnect({ afterChunks: 2 }),
    more: { options: { reasoning: { ...BASE, inlineThinkTags: true }, "model-request-retry": { retryAfterOutput: false } } },
  });
  const answer = await broken.send("Hello.");
  assert.equal(answer.error, true);
  assert.equal(broken.model.requests.length, 1);
});

test("for an agent whose template opens the thought, reasoning streams from the first character, then the answer", async (t) => {
  covers(t, "reasoning#template-opened-thought", "reasoning.thoughtOpenedByTemplate:on");
  const h = await on(t, {
    reasoning: { inlineThinkTags: true, thinkingDefault: "on" },
    answer: say("Weigh it.</think>\nThe answer.", { chunkSize: 3 }),
    more: { agentOptions: { lead: { reasoning: { thoughtOpenedByTemplate: true } } } },
  });
  const answer = await h.send("Hello.");
  assert.equal(answer.text, "The answer.");
  assert.equal(reasoningOf(h), "Weigh it.");
  const reasoning = h.eventsOf("stream").filter((item) => item.kind === "reasoning").map((item) => item.text).join("");
  assert.equal(reasoning, "Weigh it.");
});

test("two agents of one harness read a template-opened thought each by its own setting", async (t) => {
  covers(t, "reasoning.thoughtOpenedByTemplate:per-agent");
  const text = "Weigh it.</think>The answer.";
  const h = await harness(t, {
    features: FEATURES,
    preset: "littlewhale",
    agents: [{}, { id: "critic" }],
    swarm: { agents: [{ agentId: "lead", startOnLaunch: true }, { agentId: "critic", startOnLaunch: true }] },
    options: { reasoning: { ...BASE, inlineThinkTags: true, thinkingDefault: "on" }, "agent-definition": { startAgents: "all-marked" } },
    agentOptions: { lead: { reasoning: { thoughtOpenedByTemplate: true } } },
    script: { lead: [say(text)], critic: [say(text)] },
  });
  assert.equal((await h.send("Hello.")).text, "The answer.");
  await h.requested(1, "critic");
  const critic = (await h.node.agents()).find((agent) => agent.agentId === "critic");
  const answered = () => h.sessionEvents(critic.session).find((event) => event.type === "assistant/message");
  if (!answered()) await h.next("session", (event) => event.session === critic.session && event.event.type === "assistant/message");
  const blocks = answered().data.message.content;
  assert.equal(blocks.filter((block) => block.type === "text").map((block) => block.text).join(""), text);
});

test("an effort a custom route refused is accepted once the model says the levels it offers", async (t) => {
  covers(t, "reasoning#declared-efforts");
  const lead = (extra) => ({ features: FEATURES, agents: [{ models: [{ providerId: "scripted", modelId: "thinker", contextWindow: 32768, maxOutput: 4096, effort: "high", ...extra }] }], options: { reasoning: BASE }, script: [], routes: [{ match: (request) => request.model === "thinker", respond: say("Done.") }] });
  // Without the levels, the route offers none, and DeepSeek Harness refuses the effort.
  const refused = await harness(t, lead({})).then(
    async (h) => h.send("Hello.").then((answer) => answer.error, () => true),
    () => true,
  );
  assert.equal(refused, true);
  const h = await harness(t, lead({ efforts: ["none", "low", "high"] }));
  const answer = await h.send("Hello.");
  assert.equal(answer.error, false);
  assert.equal(h.model.requests[0].body.reasoning_effort, "high");
});
