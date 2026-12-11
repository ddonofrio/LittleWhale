// A definition's services: models that are not chat models, checked like the rest of a definition.
import assert from "node:assert/strict";
import { test } from "node:test";
import { checkDefinition } from "./check.mjs";
import { checkServices, SERVICE_IDS, SERVICES, serviceProviderIds } from "./services.mjs";

const base = (services) => ({
  version: 1,
  providers: [{ id: "router", kind: "openrouter", api: "openai", baseURL: "" }],
  agents: [{ id: "lead", name: "Lead", models: [{ providerId: "router", modelId: "m" }], tools: [] }],
  swarms: [{ id: "main", agents: [{ agentId: "lead", startOnLaunch: true }] }],
  ...(services === undefined ? {} : { services }),
});

const problems = (services) => {
  const found = [];
  checkServices(services, ["router"], (path, message) => found.push({ path, message }));
  return found;
};

test("a service naming a provider and a model is kept with its settings", () => {
  const result = checkDefinition(base({ embeddings: { providerId: "router", modelId: "baai/bge-base-en-v1.5", dimensions: 384 } }));
  assert.equal(result.ok, true);
  assert.deepEqual(result.definition.services, { embeddings: { providerId: "router", modelId: "baai/bge-base-en-v1.5", dimensions: 384 } });
});

test("a definition without services has none in its completed form", () => {
  assert.equal("services" in checkDefinition(base()).definition, false);
});

test("the services the engine knows are embeddings, image, video, speech, and transcription", () => {
  assert.deepEqual(SERVICE_IDS, ["embeddings", "image", "video", "speech", "transcription"]);
});

test("each service a client lists has a title and a line on what it is for", () => {
  assert.deepEqual(SERVICES.map((service) => service.id), SERVICE_IDS);
  for (const service of SERVICES) assert.ok(service.title && service.summary.endsWith("."), service.id);
});

test("an unknown service, a missing provider, and a missing model are problems with a path", () => {
  assert.deepEqual(problems({ music: { providerId: "router", modelId: "x" } }).map((problem) => problem.path), ["services.music"]);
  assert.match(problems({ music: {} })[0].message, /There is no service "music"\. Use one of embeddings, image/);
  assert.deepEqual(problems({ embeddings: { providerId: "nowhere", modelId: "" } }).map((problem) => problem.path), ["services.embeddings.providerId", "services.embeddings.modelId"]);
  assert.deepEqual(problems({ image: "dall-e" }).map((problem) => problem.path), ["services.image"]);
  assert.deepEqual(problems([]).map((problem) => problem.path), ["services"]);
  assert.equal(checkDefinition(base({ speech: { providerId: "gone", modelId: "tts" } })).ok, false);
});

test("the providers the services name are listed once each", () => {
  assert.deepEqual(serviceProviderIds({ services: { embeddings: { providerId: "a" }, image: { providerId: "b" }, speech: { providerId: "a" } } }), ["a", "b"]);
  assert.deepEqual(serviceProviderIds({}), []);
});
