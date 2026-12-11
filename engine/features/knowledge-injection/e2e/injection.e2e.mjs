// The knowledge-injection feature through the public API, on the scripted model with a scripted embeddings service
// whose vectors the tests set: an injection for a small model, none below the floor or for a large model, whole
// attached documents and their cap, the three styles, the exchange in later requests, and nothing archived of it.
import assert from "node:assert/strict";
import { call, covers, harness, say, test } from "../../../testing/index.mjs";
import { CORE, contextOptions, messagesOf, recordsOf, smallAgent, userTexts } from "../../compaction-strategy/e2e/helpers.mjs";
import { INLINE_OPEN } from "../rules.mjs";

/** The folder's files: one about whales, one about gardens. */
const FILES = { "notes/whales.md": "Blue whales sing at dawn. Their call is WHALE_FACT_1.", "notes/garden.md": "Water the tomatoes twice a week." };

/** Questions, and the similarity of each to the whale note. */
const CLOSE = "Tell me about the singing giants";
const NEAR = "Something faintly related";
const FAR = "What should I cook tonight?";

/**
 * Vectors of four numbers: the whale note and CLOSE are the same; NEAR is at 0.65 from them; the garden note is far
 * from everything; every other text is the same as every other.
 * @param {string} text
 */
function vectorOf(text) {
  if (text.includes("Blue whales sing") || text.includes(CLOSE)) return [1, 0, 0, 0];
  if (text.includes(NEAR)) return [0.65, Math.sqrt(1 - 0.65 ** 2), 0, 0];
  if (text.includes("tomatoes")) return [0, 0, 1, 0];
  return [0, 0, 0, 1];
}

/** The scripted embeddings service's answers, with the vectors above. */
const endpoints = { embeddings: ({ body }) => ({ object: "list", model: body.model, data: body.input.map((text, index) => ({ object: "embedding", index, embedding: vectorOf(text) })) }) };

/** The feature's options over its own preset's. */
const injection = (own = {}) => ({ "knowledge-injection": { knowledgeAutoInject: "smallModels", wholeDocumentMaxTokens: 6000, knowledgeInjection: "toolExchange", ...own } });

/** A harness of one agent (`id` names its model, which says its size) asked one question. */
function asking(t, { id = "small-3b", own = {}, tools = [], script = [say("Answered.")], features = ["knowledge-injection"], options = {}, ...spec } = {}) {
  return harness(t, { features, agents: [{ id, tools }], files: FILES, services: { embeddings: {} }, endpoints, options: { ...injection(own), ...options }, script, ...spec });
}

/** The injected exchange of a request: the assistant call and the tool message, or null. */
function exchangeOf(request) {
  const messages = messagesOf(request);
  const at = messages.findIndex((message) => message.tool_calls?.some((item) => item.id.startsWith("rag_auto_")));
  return at < 0 ? null : messages.slice(at, at + 2);
}

const records = (h) => recordsOf(h, "knowledge-injection");

test("a 3B model with a passage close in meaning gets a knowledge_search exchange after its message, before any output", async (t) => {
  covers(t, "knowledge-injection#small-model-injects", "knowledge-injection.knowledgeAutoInject:smallModels", "knowledge-injection.knowledgeInjection:toolExchange");
  const h = await asking(t);
  await h.send(CLOSE);
  const [first] = h.requests("small-3b");
  const messages = messagesOf(first);
  const [callMessage, resultMessage] = exchangeOf(first);
  assert.match(callMessage.tool_calls[0].id, /^rag_auto_[0-9a-f]{12}$/);
  assert.equal(callMessage.tool_calls[0].function.name, "knowledge_search");
  assert.deepEqual(JSON.parse(callMessage.tool_calls[0].function.arguments), { query: CLOSE });
  assert.equal(resultMessage.tool_call_id, callMessage.tool_calls[0].id);
  assert.match(resultMessage.content, /^<chunk id="1" source="notes\/whales\.md" lines="1">\nBlue whales sing at dawn\. Their call is WHALE_FACT_1\.\n<\/chunk>$/);
  assert.equal(messages.indexOf(resultMessage), messages.length - 1, "the exchange is the last thing before the model answers");
  assert.ok(messages.slice(0, messages.indexOf(callMessage)).some((message) => message.role === "user" && JSON.stringify(message.content).includes(CLOSE)));
  assert.deepEqual(records(h).map((record) => [record.kind, record.passages]), [["exchange", 1]]);
});

test("when the best passage is at 0.65, below the floor, nothing is injected", async (t) => {
  covers(t, "knowledge-injection#below-floor", "knowledge-injection.knowledgeAutoInject:on");
  const h = await asking(t, { own: { knowledgeAutoInject: "on" } });
  await h.send(NEAR);
  assert.equal(exchangeOf(h.requests("small-3b")[0]), null);
  assert.deepEqual(records(h).map((record) => record.reason), ["no-match"]);
});

test("under smallModels a 70B model gets no injection", async (t) => {
  covers(t, "knowledge-injection#large-model-skips");
  const h = await asking(t, { id: "big-70b" });
  await h.send(CLOSE);
  assert.equal(exchangeOf(h.requests("big-70b")[0]), null);
  assert.deepEqual(records(h).map((record) => record.reason), ["model"]);
});

test("with injection off nothing is retrieved or recorded", async (t) => {
  covers(t, "knowledge-injection.knowledgeAutoInject:off");
  const h = await asking(t, { own: { knowledgeAutoInject: "off" } });
  await h.send(CLOSE);
  assert.equal(exchangeOf(h.requests("small-3b")[0]), null);
  assert.equal(records(h).length, 0);
  assert.equal(h.model.requests.filter((request) => request.path === "/v1/embeddings").length, 0);
});

test("an injected exchange is in every later request that holds its message, the same each time; only a turn's first step injects", async (t) => {
  covers(t, "knowledge-injection#stable-exchange", "knowledge-injection.knowledgeInjection:toolWhenOffered");
  const h = await asking(t, { tools: ["knowledge_search"], own: { knowledgeInjection: "toolWhenOffered" }, script: [call("knowledge_search", { query: "garden" }), say("First."), say("Second.")] });
  await h.send(CLOSE);
  await h.send(FAR);
  const [first, second, third] = h.requests("small-3b");
  assert.ok(exchangeOf(first));
  assert.deepEqual(exchangeOf(second), exchangeOf(first), "the second step carries the same exchange");
  assert.deepEqual(exchangeOf(third), exchangeOf(first), "the next turn still carries it");
  assert.deepEqual(records(h).map((record) => record.kind), ["exchange", "skipped"], "one injection, then the next turn's own decision");
});

test("as a block before the message, the passages are in the logged message itself", async (t) => {
  covers(t, "knowledge-injection.knowledgeInjection:inline");
  const h = await asking(t, { own: { knowledgeInjection: "inline" }, script: [say("One."), say("Two.")] });
  await h.send(CLOSE);
  await h.send(FAR);
  const [first, second] = h.requests("small-3b");
  assert.equal(exchangeOf(first), null);
  const injected = userTexts(first).find((text) => text.startsWith(INLINE_OPEN));
  assert.ok(injected?.endsWith(`</retrieved_knowledge>\n\n${CLOSE}`), injected);
  assert.match(injected, /WHALE_FACT_1/);
  assert.ok(userTexts(second).includes(injected), "the next request repeats it as logged");
});

test("an agent's own injection options win over the harness's", async (t) => {
  covers(t, "knowledge-injection.knowledgeAutoInject:per-agent", "knowledge-injection.knowledgeInjection:per-agent", "knowledge-injection.wholeDocumentMaxTokens:per-agent");
  const h = await asking(t, {
    own: { knowledgeAutoInject: "off", knowledgeInjection: "toolExchange", wholeDocumentMaxTokens: 6000 },
    agentOptions: { "small-3b": { "knowledge-injection": { knowledgeAutoInject: "on", knowledgeInjection: "inline", wholeDocumentMaxTokens: 0 } } },
  });
  await h.send(CLOSE);
  assert.ok(userTexts(h.requests("small-3b")[0]).some((text) => text.startsWith(INLINE_OPEN)));
});

/** Two documents of `chars` characters each, attached to one message. */
const reports = (chars) => [
  { name: "a.md", text: `Report A. ${"alpha ".repeat(Math.ceil(chars / 6))}`.slice(0, chars) },
  { name: "b.md", text: `Report B. ${"bravo ".repeat(Math.ceil(chars / 6))}`.slice(0, chars) },
];

/** A harness that attaches two reports to its question. */
async function attaching(t, chars, own = {}) {
  const h = await asking(t, { features: ["attachments-in-context", "knowledge-injection"], own, options: { "attachments-in-context": { attachmentDelivery: "pathNote", pastedTextAsFileOverChars: null, cutOversizedAttachments: false } } });
  await h.send({ text: "Summarize the two reports.", files: reports(chars) });
  return h;
}

test("two attached documents of 3000 tokens together go in whole, in order", async (t) => {
  covers(t, "knowledge-injection#whole-documents", "knowledge-injection.wholeDocumentMaxTokens:typical");
  const h = await attaching(t, 6000);
  const [, result] = exchangeOf(h.requests("small-3b")[0]);
  const [a, b] = reports(6000);
  assert.equal(result.content, `<chunk id="1" source="attachments/a.md">\n${a.text}\n</chunk>\n\n<chunk id="2" source="attachments/b.md">\n${b.text}\n</chunk>`);
  assert.equal(records(h)[0].whole, true);
});

test("attached documents of 7000 tokens together are over the cap, and their best passages go in instead", async (t) => {
  covers(t, "knowledge-injection#whole-documents-over-cap");
  const h = await attaching(t, 14000);
  const [, result] = exchangeOf(h.requests("small-3b")[0]);
  const chunks = result.content.match(/<chunk [^>]*>/g) ?? [];
  assert.ok(chunks.length >= 1 && chunks.length <= 4, `${chunks.length} passages`);
  assert.ok(chunks.every((chunk) => /source="attachments\/[ab]\.md" lines="/.test(chunk)), chunks.join(" "));
  assert.equal(records(h)[0].whole, false);
});

test("with wholeDocumentMaxTokens 0 attached documents never go in whole", async (t) => {
  covers(t, "knowledge-injection.wholeDocumentMaxTokens:min");
  const h = await attaching(t, 400, { wholeDocumentMaxTokens: 0 });
  assert.equal(records(h)[0].whole, false);
});

test("with the largest wholeDocumentMaxTokens attached documents go in whole", async (t) => {
  covers(t, "knowledge-injection.wholeDocumentMaxTokens:max");
  const h = await attaching(t, 14000, { wholeDocumentMaxTokens: 1_000_000 });
  assert.equal(records(h)[0].whole, true);
});

test("an injection is not archived, and a search of the conversation does not find it", async (t) => {
  covers(t, "knowledge-injection#not-archived");
  const features = [...CORE, "checkpoint-reset", "conversation-archive", "knowledge-injection"];
  const h = await harness(t, {
    features,
    agents: [smallAgent({ id: "small-3b", contextWindow: 8000, tools: ["knowledge_search"] })],
    files: FILES,
    services: { embeddings: {} },
    endpoints,
    options: {
      ...contextOptions({ "compaction-strategy": { compactionStrategy: "checkpoint" } }, features),
      "conversation-archive": { conversationArchive: "searchable", autoRecall: false, transcriptFile: false },
      ...injection({ knowledgeInjection: "inline" }),
    },
    script: { "small-3b": [say("Whales noted."), say("Cooking noted."), call("knowledge_search", { query: "WHALE_FACT_1", scope: "conversation" }), say("Searched.")] },
  });
  await h.send(CLOSE);
  await h.send(FAR);
  await h.node.command("compact", { session: h.node.session });
  await h.send("Search the conversation for WHALE_FACT_1.");
  const result = h.lastToolResult();
  assert.equal(result.error, false);
  assert.match(result.text, /Tell me about the singing giants/, "the user's own words are archived");
  assert.doesNotMatch(result.text, /WHALE_FACT_1|retrieved_knowledge/);
});
