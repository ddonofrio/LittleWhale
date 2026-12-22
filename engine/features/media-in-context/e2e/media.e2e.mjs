// The media-in-context feature through the public API: where a tool's images go under each placement, the cap on
// images in context and its steps, images stripped after a compaction, a model that cannot see under each choice, a
// route's image budget, and an agent's own options.
import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { call, covers, harness, say, test } from "../../../testing/index.mjs";
import { CORE, contextOptions, smallAgent } from "../../compaction-strategy/e2e/helpers.mjs";
import { ADAPTER_CAPTION, IMAGE_TURN_TEXT } from "../rules.mjs";

const FEATURES = ["token-budget", "media-in-context"];
const PIXEL = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");
/** A one-pixel image, a different one for each `n`, as a message carries it. */
const picture = (n) => ({ data: Buffer.concat([PIXEL, Buffer.from([n])]).toString("base64"), mimeType: "image/png", name: `p${n}.png` });

const options = (media = {}, own = {}, features = FEATURES) =>
  contextOptions({ "media-in-context": { toolImagesPlacement: "userTurnIfUnsupported", maxImagesInContext: null, stripImagesAfterCompaction: false, imagesForTextOnlyModels: "refuse", ...media }, ...own }, features);

/** The image parts of a request. */
const imagesOf = (request) => request.body.messages.flatMap((message) => (Array.isArray(message.content) ? message.content.filter((part) => part?.type === "image_url") : []));
/** The text of a request. */
const textOf = (request) => JSON.stringify(request.body.messages);

/** A vision agent that reads two images in one step, under some media options. */
async function twoImages(t, media = {}, more = {}) {
  const h = await harness(t, {
    features: FEATURES,
    agents: [{ tools: ["read_image"], input: ["text", "image"] }],
    options: options(media),
    script: [{ ...call("read_image", { file_path: "a.png" }), toolCalls: [...call("read_image", { file_path: "a.png" }).toolCalls, ...call("read_image", { file_path: "b.png", }, { id: "second" }).toolCalls] }, say("Two pictures.")],
    ...more,
  });
  await writeFile(join(h.folder, "a.png"), PIXEL);
  await writeFile(join(h.folder, "b.png"), Buffer.concat([PIXEL, Buffer.from([1])]));
  const answer = await h.send("Look at a.png and b.png.");
  assert.equal(answer.error, false, answer.text);
  return h;
}

test("always after the result: the tool's images follow in a user message with Unsloth Studio's caption, and no two user messages touch", async (t) => {
  covers(t, "media-in-context#user-turn", "media-in-context.toolImagesPlacement:userTurn");
  const h = await twoImages(t, { toolImagesPlacement: "userTurn" });
  const messages = h.requests().at(-1).body.messages;
  const at = messages.findIndex((message) => Array.isArray(message.content) && message.content[0]?.text === IMAGE_TURN_TEXT);
  assert.ok(at > 0, "the captioned turn is there");
  assert.equal(messages[at - 1].role, "tool");
  assert.equal(messages[at].content.filter((part) => part.type === "image_url").length, 2);
  assert.notEqual(messages[at + 1]?.role, "user", "a user message right after it is merged into it");
});

test("after the result only where needed: on Chat Completions the images follow as the adapter sends them", async (t) => {
  covers(t, "media-in-context#if-unsupported", "media-in-context.toolImagesPlacement:userTurnIfUnsupported");
  const h = await twoImages(t);
  const last = h.requests().at(-1);
  assert.ok(textOf(last).includes(ADAPTER_CAPTION));
  assert.equal(imagesOf(last).length, 2);
});

test("in the tool result: each tool message carries its own image", async (t) => {
  covers(t, "media-in-context#in-tool-result", "media-in-context.toolImagesPlacement:inToolResult");
  const h = await twoImages(t, { toolImagesPlacement: "inToolResult" });
  const messages = h.requests().at(-1).body.messages;
  const tools = messages.filter((message) => message.role === "tool");
  assert.deepEqual(tools.map((message) => message.content.filter((part) => part.type === "image_url").length), [1, 1]);
  assert.ok(!textOf(h.requests().at(-1)).includes(ADAPTER_CAPTION));
});

/** A vision agent sent one picture a turn for `turns` turns, under a cap. */
async function picturesOneByOne(t, maxImagesInContext, turns = 9, agentOptions) {
  const h = await harness(t, {
    features: FEATURES,
    agents: [{ input: ["text", "image"] }],
    options: options({ maxImagesInContext }),
    ...(agentOptions ? { agentOptions } : {}),
    script: Array.from({ length: turns }, (_, index) => say(`Seen ${index}.`)),
  });
  for (let n = 1; n <= turns; n += 1) await h.send({ text: `Picture ${n}.`, images: [picture(n)] });
  return h;
}

test("with four images kept, nine pictures leave at most four in a request, dropped four at a time, the rest as placeholders", async (t) => {
  covers(t, "media-in-context#cap-in-steps", "media-in-context.maxImagesInContext:typical", "preset:littlewhale");
  const h = await picturesOneByOne(t, 4);
  assert.deepEqual(h.requests().map((request) => imagesOf(request).length), [1, 2, 3, 4, 1, 2, 3, 4, 1]);
  assert.match(textOf(h.requests().at(-1)), /image omitted to fit request image limits/);
});

test("with twelve images kept, six go at once, and between drops each request begins with the whole of the one before", async (t) => {
  covers(t, "media-in-context#cap-in-steps");
  const h = await picturesOneByOne(t, 12, 20);
  assert.deepEqual(h.requests().map((request) => imagesOf(request).length), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 7, 8, 9, 10, 11, 12, 7, 8]);
  const sent = h.requests().map((request) => request.body.messages.map((message) => JSON.stringify(message)));
  const changed = sent.flatMap((messages, at) => (at && sent[at - 1].some((message, index) => messages[index] !== message) ? [at + 1] : []));
  assert.deepEqual(changed, [13, 19], "only a drop changes what was sent before");
});

test("with one image kept, only the newest is sent; with a hundred or no limit, all are", async (t) => {
  covers(t, "media-in-context.maxImagesInContext:min", "media-in-context.maxImagesInContext:max", "media-in-context.maxImagesInContext:unlimited");
  const one = await picturesOneByOne(t, 1, 3);
  assert.deepEqual(one.requests().map((request) => imagesOf(request).length), [1, 1, 1]);
  for (const limit of [100, null]) {
    const all = await picturesOneByOne(t, limit, 3);
    assert.deepEqual(all.requests().map((request) => imagesOf(request).length), [1, 2, 3], String(limit));
  }
});

/** An agent whose models take images. */
const seeing = (agent) => ({ ...agent, models: agent.models.map((model) => ({ ...model, input: ["text", "image"] })) });

/** A vision agent with a 4000-token window, sent a picture and some words each turn until its turns are dropped. */
async function picturesUntilCompaction(t, media, agentOptions) {
  const features = [...CORE, "rolling-drop", "media-in-context"];
  const h = await harness(t, {
    features,
    agents: [seeing(smallAgent({ contextWindow: 4000 }))],
    options: options(media, { "compaction-strategy": { compactionStrategy: "rolling" } }, features),
    ...(agentOptions ? { agentOptions } : {}),
    script: Array.from({ length: 4 }, (_, index) => say(`Seen ${index}.`)),
  });
  for (let n = 1; n <= 4; n += 1) await h.send({ text: `Picture ${n}. ${"x".repeat(3000)}`, images: [picture(n)] });
  const compacted = h.sessionEvents(h.node.session).some((event) => event.type === "plugin:littlewhale/compaction-strategy");
  assert.ok(compacted, "a compaction ran");
  return h;
}

test("after a compaction with stripping on, no image older than the newest message is sent", async (t) => {
  covers(t, "media-in-context#strip-after-compaction", "media-in-context.stripImagesAfterCompaction:on");
  const h = await picturesUntilCompaction(t, { stripImagesAfterCompaction: true });
  assert.equal(imagesOf(h.requests().at(-1)).length, 1);
});

test("with stripping off, the images a compaction left are still sent", async (t) => {
  covers(t, "media-in-context.stripImagesAfterCompaction:off");
  const h = await picturesUntilCompaction(t, { stripImagesAfterCompaction: false });
  assert.ok(imagesOf(h.requests().at(-1)).length > 1);
});

test("an agent's own stripping overrides the harness's", async (t) => {
  covers(t, "media-in-context.stripImagesAfterCompaction:per-agent");
  const h = await picturesUntilCompaction(t, { stripImagesAfterCompaction: false }, { lead: { "media-in-context": { stripImagesAfterCompaction: true } } });
  assert.equal(imagesOf(h.requests().at(-1)).length, 1);
});

test("a model that cannot see reads a placeholder naming each image, and read_image answers the same", async (t) => {
  covers(t, "media-in-context#text-only-placeholder", "media-in-context.imagesForTextOnlyModels:placeholder");
  const h = await harness(t, {
    features: FEATURES,
    agents: [{ tools: ["read_image"], input: ["text"] }],
    options: options({ imagesForTextOnlyModels: "placeholder" }),
    script: [call("read_image", { file_path: "a.png" }), say("I cannot see it.")],
  });
  await writeFile(join(h.folder, "a.png"), PIXEL);
  const answer = await h.send({ text: "What is this?", images: [picture(7)] });
  assert.equal(answer.error, false, answer.text);
  const last = h.requests().at(-1);
  assert.equal(imagesOf(last).length, 0);
  assert.ok(textOf(last).includes("[image p7.png: this model cannot see images]"));
  const result = h.lastToolResult();
  assert.equal(result.text, "[image a.png: this model cannot see images]");
});

test("a model that cannot see, given an image under refuse, ends the turn with an error naming it", async (t) => {
  covers(t, "media-in-context#text-only-refuse", "media-in-context.imagesForTextOnlyModels:refuse");
  const h = await harness(t, { features: FEATURES, agents: [{ input: ["text"] }], options: options({ imagesForTextOnlyModels: "refuse" }), script: [say("Unreachable.")] });
  const answer = await h.send({ text: "What is this?", images: [picture(7)] });
  assert.equal(answer.error, true);
  assert.match(answer.text, /The model lead cannot see images/);
  assert.equal(h.requests().length, 0);
});

test("an agent's own placement, cap, and text-only choice override the harness's", async (t) => {
  covers(t, "media-in-context.toolImagesPlacement:per-agent", "media-in-context.maxImagesInContext:per-agent", "media-in-context.imagesForTextOnlyModels:per-agent");
  const h = await twoImages(t, {}, { agentOptions: { lead: { "media-in-context": { toolImagesPlacement: "userTurn", maxImagesInContext: 1 } } } });
  const last = h.requests().at(-1);
  assert.ok(textOf(last).includes(IMAGE_TURN_TEXT));
  assert.equal(imagesOf(last).length, 1);
  const blind = await harness(t, { features: FEATURES, agents: [{ input: ["text"] }], options: options({ imagesForTextOnlyModels: "refuse" }), agentOptions: { lead: { "media-in-context": { imagesForTextOnlyModels: "placeholder" } } }, script: [say("Words only.")] });
  assert.equal((await blind.send({ text: "And this?", images: [picture(3)] })).error, false);
});

test("a request past the route's image budget offloads the oldest images and is sent again, with no compaction", async (t) => {
  covers(t, "media-in-context#budget-offload");
  const h = await harness(t, { features: FEATURES, agents: [{ input: ["text", "image"] }], options: options(), script: [say("Many."), say("More."), say("Most.")] });
  // Seventeen a message: the third message's request would carry fifty-one, past the route's fifty.
  let answer;
  for (const from of [10, 30, 50]) answer = await h.send({ text: "All of these.", images: Array.from({ length: 17 }, (_, n) => picture(n + from)) });
  assert.equal(answer.error, false, answer.text);
  const types = h.sessionEvents(h.node.session).map((event) => event.type);
  assert.ok(types.includes("image/offload"));
  assert.ok(!types.includes("compaction/start"));
  assert.ok(imagesOf(h.requests().at(-1)).length <= 50);
});
