// The stream-timeouts feature through the public API, on the scripted model: an answer that never starts, an answer
// that stalls and is retried, and limits that never abort a slow answer.
import assert from "node:assert/strict";
import { covers, harness, hang, raw, say, test } from "../../../testing/index.mjs";

/** The features this file's harnesses mount: a time-out is retried by model-request-retry. */
const FEATURES = ["model-request-retry", "stream-timeouts"];

const records = (h) => h.sessionEvents().filter((event) => event.type === "plugin:littlewhale/stream-timeouts").map((event) => event.data);
const options = (timeouts, retry = { retryInitialDelayMs: 100 }) => ({ "stream-timeouts": timeouts, "model-request-retry": retry });

/** A streamed answer `Hi.` whose chunks are `delayMs` apart. */
const slow = (delayMs) => raw([
  { id: "c", object: "chat.completion.chunk", created: 0, model: "lead", choices: [{ index: 0, delta: { role: "assistant", content: "Hi" }, finish_reason: null }] },
  { id: "c", object: "chat.completion.chunk", created: 0, model: "lead", choices: [{ index: 0, delta: { content: "." }, finish_reason: "stop" }] },
  "[DONE]",
], { delayMs });

test("an answer that does not start within firstTokenTimeout fails as a time-out, and the request retries take it", async (t) => {
  covers(t, "stream-timeouts#first-token-timeout", "stream-timeouts.firstTokenTimeout:min");
  const h = await harness(t, { features: FEATURES, options: options({ firstTokenTimeout: 1, stallTimeout: 120, stallRetries: 2 }), script: [hang(), say("Done.")] });
  const answer = await h.send("Hello.");
  assert.equal(answer.text, "Done.");
  assert.equal(h.requests().length, 2);
  const retries = h.sessionEvents().filter((event) => event.type === "plugin:littlewhale/model-request-retry");
  assert.match(retries[0].data.failure.message, /did not start answering within 1000 ms/);
  assert.deepEqual(records(h), []);
});

test("an answer silent for stallTimeout is retried stallRetries times, then the turn ends", async (t) => {
  covers(t, "stream-timeouts#stall-retried", "stream-timeouts.stallTimeout:min", "stream-timeouts.stallRetries:typical", "stream-timeouts.firstTokenTimeout:typical");
  const h = await harness(t, { features: FEATURES, options: options({ firstTokenTimeout: 300, stallTimeout: 1, stallRetries: 2 }), script: [hang({ afterChunks: 1 }), hang({ afterChunks: 1 }), hang({ afterChunks: 1 }), say("never")] });
  const answer = await h.send("Hello.");
  assert.equal(answer.error, true);
  assert.equal(h.requests().length, 3);
  assert.deepEqual(records(h).map((record) => record.kind), ["retry", "retry", "give-up"]);
  assert.equal(records(h)[2].reason, "the stalled answer was retried 2 times");
});

test("with no stall retries, a stall ends the turn at once", async (t) => {
  covers(t, "stream-timeouts.stallRetries:min");
  const h = await harness(t, { features: FEATURES, options: options({ firstTokenTimeout: 300, stallTimeout: 1, stallRetries: 0 }), script: [hang({ afterChunks: 1 }), say("never")] });
  const answer = await h.send("Hello.");
  assert.equal(answer.error, true);
  assert.equal(h.requests().length, 1);
  assert.equal(records(h)[0].reason, "stalled answers are not retried");
});

test("a stall retried with no limit completes once the answer flows", async (t) => {
  covers(t, "stream-timeouts.stallRetries:unlimited", "stream-timeouts.stallTimeout:typical");
  const h = await harness(t, { features: FEATURES, options: options({ firstTokenTimeout: 300, stallTimeout: 2, stallRetries: null }), script: [hang({ afterChunks: 1 }), say("Done.")] });
  const answer = await h.send("Hello.");
  assert.equal(answer.text, "Done.");
  assert.equal(records(h)[0].stallRetries, null);
});

test("with no limits, an answer that pauses for over a second between chunks is not aborted", async (t) => {
  covers(t, "stream-timeouts#no-limit-waits", "stream-timeouts.firstTokenTimeout:unlimited", "stream-timeouts.stallTimeout:unlimited");
  const h = await harness(t, { features: FEATURES, options: options({ firstTokenTimeout: null, stallTimeout: null, stallRetries: 2 }), script: [slow(1500)] });
  const answer = await h.send("Hello.");
  assert.equal(answer.text, "Hi.");
  assert.equal(h.requests().length, 1);
});

test("the largest time-outs are accepted and a normal answer completes under them", async (t) => {
  covers(t, "stream-timeouts.firstTokenTimeout:max", "stream-timeouts.stallTimeout:max", "stream-timeouts.stallRetries:max");
  const h = await harness(t, { features: FEATURES, options: options({ firstTokenTimeout: 604800, stallTimeout: 3600, stallRetries: 100 }), script: [say("Done.")] });
  assert.equal((await h.send("Hello.")).text, "Done.");
});
