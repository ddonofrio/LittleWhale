import assert from "node:assert/strict";
import { test } from "node:test";
import { apply, serviceBody, serviceError, serviceURL } from "./services.mjs";

const route = { providerId: "router", modelId: "embedder", baseURL: "http://127.0.0.1:9/tok/router/", api: "openai", settings: { dimensions: 8 } };

/** The service a fake Cordis context receives from `apply`. */
function provided(config) {
  const ctx = { provide: (key, value) => (ctx[key] = value) };
  apply(ctx, config);
  return ctx.littlewhaleServices;
}

test("a service's path is under its provider's gateway URL", () => {
  assert.equal(serviceURL(route, "/embeddings"), "http://127.0.0.1:9/tok/router/embeddings");
  assert.equal(serviceURL({ baseURL: "http://x/v1" }, "images/generations"), "http://x/v1/images/generations");
});

test("the body names the service's model unless the caller names one", () => {
  assert.deepEqual(serviceBody(route, { input: ["a"] }), { model: "embedder", input: ["a"] });
  assert.deepEqual(serviceBody(route, { model: "other", input: [] }), { model: "other", input: [] });
});

test("an answer that is not a success is told in the provider's words, or by its status", () => {
  assert.equal(serviceError("embeddings", { status: 400, json: { error: { message: "Bad input." } } }), "The embeddings service answered with status 400: Bad input.");
  assert.equal(serviceError("image", { status: 503, json: null, text: "" }), "The image service answered with status 503.");
});

test("the service says which services the node has, and their settings", () => {
  const services = provided({ services: { embeddings: route } });
  assert.equal(services.has("embeddings"), true);
  assert.equal(services.has("image"), false);
  assert.deepEqual(services.ids(), ["embeddings"]);
  assert.deepEqual(services.get("embeddings"), { providerId: "router", modelId: "embedder", api: "openai", settings: { dimensions: 8 } });
  assert.equal(services.get("speech"), null);
});

test("a request goes to the gateway with the model and the service's purpose, and returns the parsed answer", async (t) => {
  const sent = [];
  const original = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    sent.push({ url, init });
    return new Response(JSON.stringify({ data: [{ embedding: [1, 0] }] }), { status: 200, headers: { "content-type": "application/json" } });
  };
  t.after(() => (globalThis.fetch = original));
  const answer = await provided({ services: { embeddings: route } }).request("embeddings", { path: "/embeddings", body: { input: ["hi"] }, session: "s1" });
  assert.equal(answer.ok, true);
  assert.deepEqual(answer.json, { data: [{ embedding: [1, 0] }] });
  assert.equal(sent[0].url, "http://127.0.0.1:9/tok/router/embeddings");
  assert.deepEqual(JSON.parse(sent[0].init.body), { model: "embedder", input: ["hi"] });
  assert.equal(sent[0].init.headers["x-littlewhale-purpose"], "embeddings");
  assert.equal(sent[0].init.headers["x-littlewhale-session"], "s1");
});

test("a request for a service the node lacks, or that cannot be reached, fails with a sentence", async (t) => {
  const services = provided({ services: { embeddings: route } });
  await assert.rejects(services.request("image", { path: "/images/generations" }), /This harness has no image service\. Name a model for it in the definition's services\.image\./);
  const original = globalThis.fetch;
  globalThis.fetch = async () => {
    throw new TypeError("fetch failed", { cause: new Error("connect ECONNREFUSED") });
  };
  t.after(() => (globalThis.fetch = original));
  await assert.rejects(services.request("embeddings", { path: "/embeddings", body: {} }), /The embeddings service could not be reached: connect ECONNREFUSED\./);
});

test("a form request is sent as multipart with the service's model unless the form names one", async (t) => {
  const sent = [];
  const original = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    sent.push({ url, init });
    return new Response(JSON.stringify({ text: "hi" }), { status: 200, headers: { "content-type": "application/json" } });
  };
  t.after(() => (globalThis.fetch = original));
  const services = provided({ services: { transcription: { ...route, modelId: "whisper" } } });
  const form = new FormData();
  form.set("file", new Blob([Buffer.from("RIFF")], { type: "audio/wav" }), "a.wav");
  const answer = await services.request("transcription", { path: "/audio/transcriptions", form });
  assert.equal(answer.json.text, "hi");
  assert.equal(sent[0].init.body, form);
  assert.equal(form.get("model"), "whisper");
  assert.equal("content-type" in sent[0].init.headers, false, "fetch sets the multipart boundary itself");
  const named = new FormData();
  named.set("model", "other");
  await services.request("transcription", { path: "/audio/transcriptions", form: named });
  assert.equal(named.get("model"), "other");
});
