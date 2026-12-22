// The abnormal-finish feature through the public API, on the scripted model: empty replies asked for again and
// given up on, a stream with no finish reason, a reply that only thought (accepted, asked for again, or shown), and
// a reply the content filter stopped.
import assert from "node:assert/strict";
import { covers, empty, harness, say, test } from "../../../testing/index.mjs";
import { CONTENT_FILTER_TEXT, INCOMPLETE_RESPONSE_TEXT, PROMOTED_NOTICE } from "../rules.mjs";

/** A lead with the feature's options, answering with `script`. */
function finish(t, { options = {}, script }) {
  return harness(t, {
    features: ["abnormal-finish"],
    options: { "abnormal-finish": { emptyResponseRetries: 2, reasoningOnlyAnswer: "promote", ...options } },
    script,
  });
}

const records = (h, kind) => h.sessionEvents().filter((event) => event.type === "plugin:littlewhale/abnormal-finish" && (!kind || event.data.kind === kind)).map((event) => event.data);
const attempts = (h) => h.sessionEvents().filter((event) => event.type === "assistant/attempt").length;

test("an empty reply followed by a good one is asked for again and the turn completes", async (t) => {
  covers(t, "abnormal-finish#empty-retried", "abnormal-finish.emptyResponseRetries:typical");
  const h = await finish(t, { script: [say(""), say("Hello.")] });
  const answer = await h.send("Hi.");
  assert.deepEqual([answer.reason, answer.text], ["completed", "Hello."]);
  assert.equal(attempts(h), 1);
  assert.deepEqual(records(h, "retry").map((record) => [record.retry, record.maxRetries]), [[1, 2]]);
});

test("three empty replies with two retries end the turn with Kilo Code's incomplete-response error", async (t) => {
  covers(t, "abnormal-finish#empty-exhausted", "abnormal-finish.emptyResponseRetries:typical");
  const h = await finish(t, { script: [say(""), say(""), say("")] });
  const answer = await h.send("Hi.");
  assert.equal(answer.reason, "error");
  assert.match(answer.text, new RegExp(INCOMPLETE_RESPONSE_TEXT.replace(/\./g, "\\.")));
  assert.equal(h.requests().length, 3);
  assert.equal(records(h, "give-up").length, 1);
});

test("with no retries an empty reply ends the turn with its own error", async (t) => {
  covers(t, "abnormal-finish.emptyResponseRetries:min");
  const h = await finish(t, { options: { emptyResponseRetries: 0 }, script: [say(""), say("never")] });
  const answer = await h.send("Hi.");
  assert.equal(answer.reason, "error");
  assert.equal(h.requests().length, 1);
  assert.match(answer.text, /no content/);
});

test("the largest number of retries is accepted and an empty reply is asked for again", async (t) => {
  covers(t, "abnormal-finish.emptyResponseRetries:max");
  const h = await finish(t, { options: { emptyResponseRetries: 20 }, script: [say(""), say("Hello.")] });
  assert.equal((await h.send("Hi.")).text, "Hello.");
});

test("with no limit an empty reply is asked for again until one is not empty", async (t) => {
  covers(t, "abnormal-finish.emptyResponseRetries:unlimited");
  const h = await finish(t, { options: { emptyResponseRetries: null }, script: [...Array.from({ length: 25 }, () => say("")), say("Hello.")] });
  assert.equal((await h.send("Hi.")).text, "Hello.");
  assert.equal(h.requests().length, 26);
});

test("a stream that ends without a finish reason and without output is asked for again", async (t) => {
  covers(t, "abnormal-finish#unfinished-empty");
  const h = await finish(t, { script: [empty(), say("Hello.")] });
  const answer = await h.send("Hi.");
  assert.deepEqual([answer.reason, answer.text], ["completed", "Hello."]);
  assert.equal(records(h, "retry")[0].failure.code, "EMPTY_RESPONSE");
});

test("under promote a reply that only thought answers with its thought", async (t) => {
  covers(t, "abnormal-finish#promoted", "abnormal-finish.reasoningOnlyAnswer:promote");
  const h = await finish(t, { script: [say("", { reasoning: "The answer is 4." })] });
  const answer = await h.send("Two plus two?");
  assert.deepEqual([answer.reason, answer.text], ["completed", "The answer is 4."]);
  const message = h.sessionEvents().findLast((event) => event.type === "assistant/message").data.message;
  assert.deepEqual(message.content.map((block) => block.type), ["reasoning", "text"]);
  // The notice and the answer travel apart: on a busy machine the answer can resolve first.
  await h.seen("notice", (event) => event.feature === "abnormal-finish");
  assert.deepEqual(h.eventsOf("notice").filter((event) => event.feature === "abnormal-finish").map((event) => event.text), [PROMOTED_NOTICE]);
});

test("a reply that only thought and was cut by its token limit is not promoted", async (t) => {
  covers(t, "abnormal-finish#not-promoted-when-cut");
  const h = await finish(t, { script: [say("", { reasoning: "The answer is", finish: "length" })] });
  const answer = await h.send("Two plus two?");
  assert.equal(answer.reason, "max-tokens");
  assert.equal(records(h, "promoted").length, 0);
  const message = h.sessionEvents().findLast((event) => event.type === "assistant/message").data.message;
  assert.deepEqual(message.content.map((block) => block.type), ["reasoning"]);
});

test("under retry a reply that only thought is asked for again", async (t) => {
  covers(t, "abnormal-finish#reasoning-only-retried", "abnormal-finish.reasoningOnlyAnswer:retry");
  const h = await finish(t, { options: { reasoningOnlyAnswer: "retry" }, script: [say("", { reasoning: "Hmm." }), say("Four.")] });
  const answer = await h.send("Two plus two?");
  assert.deepEqual([answer.reason, answer.text], ["completed", "Four."]);
  assert.equal(records(h, "retry").length, 1);
});

test("under accept a reply that only thought ends the turn with an empty answer", async (t) => {
  covers(t, "abnormal-finish.reasoningOnlyAnswer:accept");
  const h = await finish(t, { options: { reasoningOnlyAnswer: "accept" }, script: [say("", { reasoning: "Hmm." })] });
  const answer = await h.send("Two plus two?");
  assert.deepEqual([answer.reason, answer.text], ["completed", ""]);
  assert.equal(h.requests().length, 1);
});

test("a reply the content filter stopped ends the turn with Kilo Code's text and is not asked for again", async (t) => {
  covers(t, "abnormal-finish#content-filtered");
  const h = await harness(t, {
    features: ["abnormal-finish", "model-request-retry"],
    options: { "abnormal-finish": { emptyResponseRetries: 2, reasoningOnlyAnswer: "promote" } },
    script: [say("Some", { finish: "content_filter" }), say("never")],
  });
  const answer = await h.send("Hi.");
  assert.equal(answer.reason, "error");
  assert.ok(answer.text.includes(CONTENT_FILTER_TEXT), answer.text);
  assert.equal(h.requests().length, 1);
  assert.equal(records(h, "filtered").length, 1);
});
