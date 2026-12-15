import assert from "node:assert/strict";
import { test } from "node:test";
import { problemsOfFeature } from "../../definition/options.mjs";
import feature, { PLUGIN } from "./feature.mjs";
import { askedDelayMs, backoffDelay, decide, failoverText, failureKind, nextModel, writesOutput } from "./rule.mjs";

const OPTIONS = { modelRetries: 4, retryInitialDelayMs: 1000, retryMaxDelayMs: 30000, retryAfterMaxMs: 60000, retryBadRequest: false, retryAfterOutput: true, retryJitter: 10 };
const run = (failure, extra = {}) => decide({ failure, retries: 0, wroteOutput: false, options: OPTIONS, random: 0.5, ...extra });

test("the feature is a sound declaration whose presets reproduce each project", () => {
  assert.deepEqual(problemsOfFeature(feature), []);
  const values = (id) => feature.options.find((option) => option.id === id).presets;
  assert.deepEqual(values("modelRetries"), { littlewhale: 4, deepseek: 5, kilo: 5, unsloth: 0 });
  assert.deepEqual(values("retryAfterMaxMs"), { littlewhale: 60000, deepseek: 10000, kilo: null, unsloth: 60000 });
  assert.deepEqual(values("retryBadRequest"), { littlewhale: false, deepseek: true, kilo: false, unsloth: false });
  assert.deepEqual(values("retryAfterOutput"), { littlewhale: true, deepseek: true, kilo: false, unsloth: false });
});

test("compile mounts the plugin with the options and every agent's models on its route", () => {
  const definition = { agents: [{ id: "a", models: [{ providerId: "p", modelId: "m1", effort: "low" }, { providerId: "p", modelId: "m2" }] }] };
  const out = feature.compile({ definition, options: OPTIONS, routes: { p: "lw-p" } });
  assert.equal(out.root[0].name, PLUGIN);
  assert.deepEqual(out.root[0].config.options, OPTIONS);
  assert.deepEqual(out.root[0].config.models["lw-a"].map((entry) => [entry.provider, entry.model, entry.effort]), [["lw-p", "m1", "low"], ["lw-p", "m2", null]]);
});

test("failures are sorted into overflow, never, bad request, transient, and other", () => {
  assert.equal(failureKind({ code: "CONTEXT_WINDOW_EXCEEDED", status: 400 }), "overflow");
  assert.equal(failureKind({ code: "AUTH", status: 401 }), "never");
  assert.equal(failureKind({ code: "QUOTA_EXCEEDED" }), "never");
  assert.equal(failureKind({ code: "INVALID_REQUEST", status: 400 }), "bad-request");
  assert.equal(failureKind({ code: "SERVER", status: 503 }), "transient");
  assert.equal(failureKind({ code: "RATE_LIMIT", status: 429 }), "transient");
  assert.equal(failureKind({ code: "PI_AI_ERROR", message: "The model is overloaded, try again later" }), "transient");
  assert.equal(failureKind({ code: "PI_AI_ERROR", message: "Resource exhausted" }), "transient");
  assert.equal(failureKind({ code: "UNKNOWN_MODEL", status: 404, message: "no such model" }), "other");
});

test("a failure that says the provider is not serving now is transient, whatever its status or code", () => {
  assert.equal(failureKind({ code: "PI_AI_ERROR", message: "server is shutting down" }), "transient");
  assert.equal(failureKind({ code: "SERVER", status: 502, message: "502: {\"message\":\"Lost connection to the model server. It may have crashed -- try reloading the model.\",\"type\":\"api_error\",\"param\":null,\"code\":null}" }), "transient");
  assert.equal(failureKind({ code: "INVALID_REQUEST", status: 400, message: "400: {\"message\":\"No model loaded. Call POST /models/load first. Or enable Model auto-switch (Settings > API) to load a requested model automatically.\",\"type\":\"invalid_request_error\",\"param\":null,\"code\":null}" }), "transient");
  assert.equal(failureKind({ code: "INVALID_REQUEST", status: 400, message: "400: Invalid value for 'temperature'." }), "bad-request");
  assert.equal(run({ code: "PI_AI_ERROR", message: "server is shutting down" }).kind, "retry");
});

test("the provider's wait is its Retry-After, else the delay its message names", () => {
  assert.equal(askedDelayMs({ providerRetryAfterMs: 1500 }), 1500);
  assert.equal(askedDelayMs({ message: "429 Rate limit reached for requests. Please try again in 2s." }), 2000);
  assert.equal(askedDelayMs({ message: "Please try again in 1m30s." }), 90000);
  assert.equal(askedDelayMs({ message: "Please try again in 120ms." }), 120);
  assert.equal(askedDelayMs({ message: "Server error." }), null);
});

test("backoff doubles from the first wait up to the longest, with symmetric jitter", () => {
  const backoff = { initialMs: 1000, maxMs: 30000, jitter: 0.1 };
  assert.deepEqual([1, 2, 3, 6].map((retry) => backoffDelay(retry, backoff, 0.5)), [1000, 2000, 4000, 30000]);
  assert.equal(backoffDelay(1, backoff, 0), 900);
  assert.equal(backoffDelay(1, backoff, 1), 1100);
  assert.equal(backoffDelay(10, backoff, 1), 30000);
});

test("a transient failure is retried after the backoff, until modelRetries", () => {
  assert.deepEqual(run({ code: "SERVER", status: 503 }), { kind: "retry", delayMs: 1000 });
  assert.deepEqual(run({ code: "SERVER", status: 503 }, { retries: 3 }), { kind: "retry", delayMs: 8000 });
  assert.deepEqual(run({ code: "SERVER", status: 503 }, { retries: 4 }), { kind: "give-up", reason: "the request was retried 4 times" });
  assert.deepEqual(run({ code: "SERVER" }, { options: { ...OPTIONS, modelRetries: 0 } }), { kind: "give-up", reason: "retries are off" });
  assert.equal(run({ code: "SERVER" }, { retries: 500, options: { ...OPTIONS, modelRetries: null } }).kind, "retry");
});

test("a Retry-After is waited for when it is at most retryAfterMaxMs, and ends retrying when longer", () => {
  assert.deepEqual(run({ code: "RATE_LIMIT", status: 429, providerRetryAfterMs: 2000 }), { kind: "retry", delayMs: 2000 });
  assert.deepEqual(run({ code: "RATE_LIMIT", providerRetryAfterMs: 70000 }), { kind: "give-up", reason: "the provider asked to wait 70000 ms, longer than 60000 ms" });
  assert.deepEqual(run({ code: "RATE_LIMIT", providerRetryAfterMs: 70000 }, { options: { ...OPTIONS, retryAfterMaxMs: null } }), { kind: "retry", delayMs: 70000 });
});

test("an HTTP 400 is retried twice, a second apart, only with retryBadRequest", () => {
  const bad = { code: "INVALID_REQUEST", status: 400 };
  assert.equal(run(bad).kind, "give-up");
  const on = { ...OPTIONS, retryBadRequest: true };
  assert.deepEqual(run(bad, { options: on }), { kind: "retry", delayMs: 1000 });
  assert.deepEqual(run(bad, { options: on, retries: 2 }), { kind: "give-up", reason: "HTTP 400 was retried 2 times" });
});

test("a failure after output is retried only with retryAfterOutput, and an overflow is passed on", () => {
  assert.equal(run({ code: "TRANSPORT" }, { wroteOutput: true }).kind, "retry");
  assert.deepEqual(run({ code: "TRANSPORT" }, { wroteOutput: true, options: { ...OPTIONS, retryAfterOutput: false } }), { kind: "give-up", reason: "Response interrupted after output" });
  assert.deepEqual(run({ code: "CONTEXT_WINDOW_EXCEEDED", status: 400 }, { options: { ...OPTIONS, retryBadRequest: true } }), { kind: "pass" });
  assert.equal(run({ code: "AUTH", status: 401 }).kind, "give-up");
});

test("output is text or a tool call, not reasoning; the next model is the one after", () => {
  assert.equal(writesOutput({ type: "text-delta" }), true);
  assert.equal(writesOutput({ type: "tool-call-delta" }), true);
  assert.equal(writesOutput({ type: "reasoning-delta" }), false);
  assert.equal(nextModel(["a", "b"], 0), "b");
  assert.equal(nextModel(["a", "b"], 1), null);
  assert.equal(nextModel(["a"], -1), null);
  assert.equal(failoverText({ model: "a" }, { model: "b" }, "retries are off"), "a failed (retries are off); b takes over.");
});
