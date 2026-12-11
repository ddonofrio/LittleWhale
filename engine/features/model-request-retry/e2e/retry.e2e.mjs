// The model-request-retry feature through the public API, on the scripted model: Retry-After, backoff until the
// retries run out, rejected requests, failures after output, a context overflow passed on, a stop during the wait,
// the counter of each step, and the agent's next model taking over.
import assert from "node:assert/strict";
import { call, covers, disconnect, fail, harness, overflow, rateLimit, say, serverError, test } from "../../../testing/index.mjs";

/** The features this file's harnesses mount: an end-to-end test runs exactly the features it names. */
const FEATURES = ["model-request-retry"];

/** The feature's records in the lead's session log. */
const records = (h, kind) => h.sessionEvents().filter((event) => event.type === "plugin:littlewhale/model-request-retry" && (!kind || event.data.kind === kind)).map((event) => event.data);

/** The milliseconds between two requests a model received. */
const gap = (requests, from, to) => requests[to].at - requests[from].at;

/** Options of the feature over the littlewhale preset. */
const retry = (options) => ({ "model-request-retry": options });

test("a 429 with Retry-After is retried after the time the provider asked for", async (t) => {
  covers(t, "model-request-retry#retry-after-honored", "model-request-retry.modelRetries:typical", "model-request-retry.retryAfterMaxMs:typical", "model-request-retry.retryJitter:typical");
  const h = await harness(t, { features: FEATURES, script: [rateLimit(2), say("Done.")] });
  const answer = await h.send("Hello.");
  assert.equal(answer.error, false);
  assert.equal(answer.text, "Done.");
  const [record] = records(h, "retry");
  assert.equal(record.delayMs, 2000);
  assert.equal(record.failure.status, 429);
  assert.ok(gap(h.requests(), 0, 1) >= 1900);
  assert.equal(h.sessionEvents().filter((event) => event.type === "assistant/attempt").length, 1);
});

test("with no retries, a 503 ends the turn at once", async (t) => {
  covers(t, "model-request-retry.modelRetries:min");
  const h = await harness(t, { features: FEATURES, options: retry({ modelRetries: 0 }), script: [serverError()] });
  const answer = await h.send("Hello.");
  assert.equal(answer.error, true);
  assert.equal(h.requests().length, 1);
  assert.deepEqual(records(h, "retry"), []);
  assert.equal(records(h, "give-up")[0].reason, "retries are off");
});

test("a 503 is retried modelRetries times with growing waits, then the turn ends with the error", async (t) => {
  covers(t, "model-request-retry#retries-exhausted", "model-request-retry.modelRetries:typical", "model-request-retry.retryInitialDelayMs:min", "model-request-retry.retryMaxDelayMs:min", "model-request-retry.retryJitter:min");
  const h = await harness(t, {
    features: FEATURES,
    options: retry({ modelRetries: 2, retryInitialDelayMs: 100, retryMaxDelayMs: 1000, retryJitter: 0 }),
    script: [serverError(), serverError(), serverError(), say("never")],
  });
  const answer = await h.send("Hello.");
  assert.equal(answer.error, true);
  assert.equal(h.requests().length, 3);
  assert.deepEqual(records(h, "retry").map((record) => [record.retry, record.delayMs]), [[1, 100], [2, 200]]);
  assert.equal(records(h, "give-up")[0].reason, "the request was retried 2 times");
});

test("the largest retry settings are accepted, and a Retry-After shorter than them is honored", async (t) => {
  covers(t, "model-request-retry.modelRetries:max", "model-request-retry.retryInitialDelayMs:max", "model-request-retry.retryMaxDelayMs:max", "model-request-retry.retryAfterMaxMs:max", "model-request-retry.retryJitter:max");
  const h = await harness(t, {
    features: FEATURES,
    options: retry({ modelRetries: 100, retryInitialDelayMs: 60000, retryMaxDelayMs: 600000, retryAfterMaxMs: 86400000, retryJitter: 100 }),
    script: [rateLimit(1), say("Done.")],
  });
  const answer = await h.send("Hello.");
  assert.equal(answer.text, "Done.");
  assert.equal(records(h, "retry")[0].delayMs, 1000);
});

test("with no limit, a request is retried until it succeeds", async (t) => {
  covers(t, "model-request-retry.modelRetries:unlimited", "model-request-retry.retryInitialDelayMs:typical", "model-request-retry.retryMaxDelayMs:typical");
  const h = await harness(t, { features: FEATURES, options: retry({ modelRetries: null, retryInitialDelayMs: 200, retryMaxDelayMs: 2000 }), script: [serverError(), serverError(), serverError(), say("Done.")] });
  const answer = await h.send("Hello.");
  assert.equal(answer.text, "Done.");
  assert.equal(records(h, "retry").length, 3);
  assert.equal(records(h, "retry")[0].maxRetries, null);
});

test("a Retry-After longer than the longest honored ends the turn without waiting", async (t) => {
  covers(t, "model-request-retry#retry-after-too-long", "model-request-retry.retryAfterMaxMs:min");
  const h = await harness(t, { features: FEATURES, options: retry({ retryAfterMaxMs: 0 }), script: [rateLimit(1), say("never")] });
  const answer = await h.send("Hello.");
  assert.equal(answer.error, true);
  assert.equal(h.requests().length, 1);
  assert.equal(records(h, "give-up")[0].reason, "the provider asked to wait 1000 ms, longer than 0 ms");
});

test("with no limit on Retry-After, a long one is waited for", async (t) => {
  covers(t, "model-request-retry.retryAfterMaxMs:unlimited");
  const h = await harness(t, { features: FEATURES, options: retry({ retryAfterMaxMs: null }), script: [rateLimit(3), say("Done.")] });
  const answer = await h.send("Hello.");
  assert.equal(answer.text, "Done.");
  assert.equal(records(h, "retry")[0].delayMs, 3000);
});

test("with retryBadRequest off, an HTTP 400 ends the turn without a retry", async (t) => {
  covers(t, "model-request-retry#bad-request-not-retried", "model-request-retry.retryBadRequest:off");
  const h = await harness(t, { features: FEATURES, options: retry({ retryBadRequest: false }), script: [fail(400, { message: "Bad field." }), say("never")] });
  const answer = await h.send("Hello.");
  assert.equal(answer.error, true);
  assert.equal(h.requests().length, 1);
});

test("with retryBadRequest on, an HTTP 400 is retried twice, one second apart", async (t) => {
  covers(t, "model-request-retry#bad-request-retried", "model-request-retry.retryBadRequest:on");
  const h = await harness(t, { features: FEATURES, options: retry({ retryBadRequest: true }), script: [fail(400), fail(400), fail(400), say("never")] });
  const answer = await h.send("Hello.");
  assert.equal(answer.error, true);
  assert.equal(h.requests().length, 3);
  assert.deepEqual(records(h, "retry").map((record) => record.delayMs), [1000, 1000]);
  assert.ok(gap(h.requests(), 0, 1) >= 950 && gap(h.requests(), 1, 2) >= 950);
});

test("with retryAfterOutput off, a stream that breaks after text ends the turn", async (t) => {
  covers(t, "model-request-retry#after-output-not-retried", "model-request-retry.retryAfterOutput:off");
  const h = await harness(t, { features: FEATURES, options: retry({ retryAfterOutput: false }), script: [disconnect({ afterChunks: 2 }), say("never")] });
  const answer = await h.send("Hello.");
  assert.equal(answer.error, true);
  assert.equal(h.requests().length, 1);
  assert.equal(records(h, "give-up")[0].reason, "Response interrupted after output");
});

test("with retryAfterOutput on, a stream that breaks after text is retried and the partial answer discarded", async (t) => {
  covers(t, "model-request-retry#after-output-retried", "model-request-retry.retryAfterOutput:on");
  const h = await harness(t, { features: FEATURES, options: retry({ retryAfterOutput: true, retryInitialDelayMs: 100 }), script: [disconnect({ afterChunks: 2 }), say("Whole answer.")] });
  const answer = await h.send("Hello.");
  assert.equal(answer.text, "Whole answer.");
  assert.equal(h.requests().length, 2);
});

test("a context overflow is not retried by this feature", async (t) => {
  covers(t, "model-request-retry#overflow-passed-on");
  const h = await harness(t, { features: FEATURES, options: retry({ retryBadRequest: true }), script: [overflow(), say("never")] });
  const answer = await h.send("Hello.");
  assert.equal(answer.error, true);
  assert.equal(h.requests().length, 1);
  assert.deepEqual(records(h), []);
});

test("stopping the agent during a retry wait ends the turn as stopped, and nothing more is sent", async (t) => {
  covers(t, "model-request-retry#stop-during-wait");
  const h = await harness(t, { features: FEATURES, script: [rateLimit(30), say("never")] });
  const sent = h.send("Hello.");
  await h.next("session", (event) => event.event.type === "plugin:littlewhale/model-request-retry");
  await h.node.stop("lead");
  const answer = await sent;
  assert.equal(answer.stopped, true);
  await new Promise((resolve) => setTimeout(resolve, 200));
  assert.equal(h.requests().length, 1);
});

test("the retry counter starts over at each step", async (t) => {
  covers(t, "model-request-retry#counter-per-step");
  const h = await harness(t, {
    features: FEATURES,
    agents: [{ tools: ["read"] }],
    files: { "a.txt": "alpha" },
    options: retry({ modelRetries: 1, retryInitialDelayMs: 100 }),
    script: [serverError(), call("read", { file_path: "a.txt" }), serverError(), say("Done.")],
  });
  const answer = await h.send("Read a.txt.");
  assert.equal(answer.text, "Done.");
  assert.deepEqual(records(h, "retry").map((record) => [record.step, record.retry]), [[1, 1], [2, 1]]);
});

/** A lead with two models, `lead` then `backup`, and the scripted answers of `backup`. */
function twoModels(t, { lead, backup, options = retry({ modelRetries: 0 }) }) {
  let count = 0;
  return harness(t, {
    features: FEATURES,
    agents: [{ tools: ["read"], models: [{ providerId: "scripted", modelId: "lead" }, { providerId: "scripted", modelId: "backup" }] }],
    files: { "a.txt": "alpha" },
    options,
    script: lead,
    routes: [{ match: (request) => request.model === "backup", respond: () => backup[Math.min(count++, backup.length - 1)] }],
  });
}

test("when the first model gives up, the next one answers the same step and the later ones", async (t) => {
  covers(t, "model-request-retry#next-model-takes-over");
  const h = await twoModels(t, { lead: [serverError()], backup: [call("read", { file_path: "a.txt" }), say("Backup done.")] });
  const answer = await h.send("Read a.txt.");
  assert.equal(answer.text, "Backup done.");
  assert.equal(h.requests("lead").length, 1);
  const backups = h.model.requests.filter((request) => request.model === "backup");
  assert.equal(backups.length, 2);
  const [takeover] = records(h, "takeover");
  assert.deepEqual([takeover.from.model, takeover.to.model], ["lead", "backup"]);
  assert.ok(h.sessionEvents().some((event) => event.type === "model/selection" && event.data.model === "backup"));
  assert.ok(h.eventsOf("notice").some((event) => event.feature === "model-request-retry" && /backup takes over/.test(event.text)));
});

test("when the last model gives up, the turn ends with the error", async (t) => {
  covers(t, "model-request-retry#last-model-gives-up");
  const h = await twoModels(t, { lead: [serverError()], backup: [serverError()] });
  const answer = await h.send("Hello.");
  assert.equal(answer.error, true);
  assert.equal(records(h, "takeover").length, 1);
  assert.equal(records(h, "give-up")[0].model, "backup");
});
