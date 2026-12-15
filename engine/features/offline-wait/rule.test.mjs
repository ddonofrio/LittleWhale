import assert from "node:assert/strict";
import { test } from "node:test";
import { problemsOfFeature } from "../../definition/options.mjs";
import { closed, firstByteTimeout, idleTimeout, unreachable } from "../../gateway/errors.mjs";
import feature, { PLUGIN } from "./feature.mjs";
import { awayWay, mayBeOffline, MAX_RESEND_MS, notServing, POLL_MS, probeURL, resendDelayMs, waitMs } from "./rule.mjs";

test("the feature is a sound declaration; compile gives each runtime route its probe address", () => {
  assert.deepEqual(problemsOfFeature(feature), []);
  const out = feature.compile({ options: { offlineWait: 5 }, routes: { s: "lw-s" }, baseURLs: { s: "http://127.0.0.1:9/token/s" } });
  assert.deepEqual(out.root, [{ id: "littlewhale-offline-wait", name: PLUGIN, config: { offlineWait: 5, probes: { "lw-s": "http://127.0.0.1:9/token/s/.littlewhale/probe" } } }]);
});

test("unreachable hosts are told apart from other failures", () => {
  assert.equal(mayBeOffline({ message: JSON.stringify(unreachable("http://127.0.0.1:1", "ECONNREFUSED").body) }), true);
  assert.equal(mayBeOffline({ message: "fetch failed" }), true);
  assert.equal(mayBeOffline({ message: "The provider did not start answering within 1000 ms" }), false);
  assert.equal(mayBeOffline({ message: "Rate limit" }), false);
});

test("the probe address and the wait", () => {
  assert.equal(probeURL("http://h/t/s/"), "http://h/t/s/.littlewhale/probe");
  assert.equal(waitMs(0), 0);
  assert.equal(waitMs(2), 120000);
  assert.equal(waitMs(null), null);
});

/** The three answers a local model server gave while it restarted behind a front that stayed up, as the runtime reported them. */
const EVIDENCE = [
  { code: "PI_AI_ERROR", message: "server is shutting down" },
  { code: "SERVER", status: 502, message: "502: {\"message\":\"Lost connection to the model server. It may have crashed -- try reloading the model.\",\"type\":\"api_error\",\"param\":null,\"code\":null}" },
  { code: "INVALID_REQUEST", status: 400, message: "400: {\"message\":\"No model loaded. Call POST /models/load first. Or enable Model auto-switch (Settings > API) to load a requested model automatically.\",\"type\":\"invalid_request_error\",\"param\":null,\"code\":null}" },
];

test("a host that answers that it is not serving now is away: the answers of a restart", () => {
  for (const failure of EVIDENCE) {
    assert.equal(notServing(failure), true, failure.message);
    assert.equal(awayWay(failure), "not-serving", failure.message);
  }
});

test("the wording of other local model servers that are stopping, starting, or have no model is away", () => {
  for (const message of [
    "503: {\"error\":{\"code\":503,\"message\":\"Loading model\",\"type\":\"unavailable_error\"}}",
    "No models loaded. Please load a model in the developer page or use the `lms load` command.",
    "Unsloth is shutting down; not starting the embed server",
    "A preview is loading a model. Please retry shortly.",
    "This server is still indexing its local models, so it cannot confirm 'm' yet. Retry shortly.",
    "The model is loading, try again later",
    "the server is restarting",
    "server is starting up",
  ]) assert.equal(notServing({ message }), true, message);
});

test("a gateway that says the server behind it is not there (502, 503, 504) is away", () => {
  for (const status of [502, 503, 504]) assert.equal(notServing({ code: "SERVER", status, message: `${status}: Bad Gateway` }), true, String(status));
});

test("a provider that is busy, refuses, or fails otherwise is not away", () => {
  for (const failure of [
    { code: "RATE_LIMIT", status: 429, message: "Rate limit reached for requests. Please try again in 1s." },
    { code: "SERVER", status: 529, message: "Overloaded" },
    { code: "SERVER", status: 503, message: "The engine is currently overloaded, please try again later." },
    { code: "SERVER", status: 503, message: "server busy, please try again. maximum pending requests exceeded" },
    { code: "INVALID_REQUEST", status: 400, message: "400: Invalid value for 'temperature'." },
    { code: "AUTH", status: 401, message: "401: Incorrect API key provided." },
    { code: "CONTEXT_WINDOW_EXCEEDED", status: 400, message: "This model's maximum context length is 8192 tokens. However, your messages resulted in 9000 tokens." },
    { code: "SERVER", status: 500, message: "500: error loading model: invalid magic" },
    { code: "TIMEOUT", message: "The provider did not start answering within 1000 ms" },
    ...[firstByteTimeout(1000), idleTimeout(1000), closed()].map((error) => ({ code: "SERVER", status: error.status, message: `${error.status}: ${JSON.stringify(error.body.error)}` })),
  ]) {
    assert.equal(notServing(failure), false, failure.message);
    assert.equal(awayWay(failure), null, failure.message);
  }
});

test("an unreachable host is the first way of being away, before what an answer says", () => {
  assert.equal(awayWay({ message: "fetch failed" }), "unreachable");
  assert.equal(awayWay({ status: 502, message: "connect ECONNREFUSED 127.0.0.1:8080" }), "unreachable");
});

test("a host that answers but does not serve is asked again after the poll interval, then twice as long, up to 30 s", () => {
  assert.equal(MAX_RESEND_MS, 30_000);
  assert.deepEqual([0, 1, 2, 3, 4, 5, 20].map(resendDelayMs), [POLL_MS, 6_000, 12_000, 24_000, 30_000, 30_000, 30_000]);
});
