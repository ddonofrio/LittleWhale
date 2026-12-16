import assert from "node:assert/strict";
import { test } from "node:test";
import { GATEWAY_KEY_ENV, PROVIDER_KINDS, gatewayRoutes, reasoningEfforts, routeName, runtimeRoutes, serviceRoutes, wireOf } from "./providers.mjs";

/** A catalog that knows openrouter's `known/chat` (OpenAI-compatible) and `known/claude` (Anthropic). */
const catalog = (kind) => (kind === "openrouter" ? new Map([["known/chat", "openai-completions"], ["known/claude", "anthropic-messages"]]) : null);

function definition(providers, models) {
  return {
    providers,
    agents: [{ id: "a", name: "A", models: models.map(([providerId, modelId, extra]) => ({ providerId, modelId, input: ["text"], ...extra })), tools: [] }],
  };
}

test("the gateway routes hold each used provider's address and protocol, without keys", () => {
  const def = definition(
    [
      { id: "or", kind: "openrouter", api: "openai", baseURL: "" },
      { id: "local", kind: "custom", api: "openai", baseURL: "http://127.0.0.1:9/v1" },
      { id: "unused", kind: "openai", api: "openai", baseURL: "" },
    ],
    [["or", "known/chat"], ["local", "m"]],
  );
  assert.deepEqual(gatewayRoutes(def), {
    routes: [
      { id: "or", api: "openai", baseURL: "https://openrouter.ai/api/v1" },
      { id: "local", api: "openai", baseURL: "http://127.0.0.1:9/v1" },
    ],
    problems: [],
  });
});

test("a provider only a service names has a gateway route, and no runtime route", () => {
  const def = {
    ...definition([{ id: "chat", kind: "custom", api: "openai", baseURL: "http://127.0.0.1:9/v1" }, { id: "vectors", kind: "openrouter", api: "openai", baseURL: "" }], [["chat", "m"]]),
    services: { embeddings: { providerId: "vectors", modelId: "baai/bge-base-en-v1.5" } },
  };
  assert.deepEqual(gatewayRoutes(def).routes.map((route) => route.id), ["chat", "vectors"]);
  assert.deepEqual(Object.keys(runtimeRoutes(def, { baseURLs: { chat: "http://g/chat", vectors: "http://g/vectors" }, catalog }).names), ["chat"]);
  assert.deepEqual(serviceRoutes(def, { vectors: "http://g/t/vectors" }), { embeddings: { providerId: "vectors", modelId: "baai/bge-base-en-v1.5", baseURL: "http://g/t/vectors", api: "openai", settings: {} } });
  assert.deepEqual(serviceRoutes(def, {}), {});
});

test("a provider without an address is a problem naming it", () => {
  const def = definition([{ id: "x", kind: "custom", api: "openai", baseURL: "" }], [["x", "m"]]);
  const { routes, problems } = gatewayRoutes(def);
  assert.deepEqual(routes, []);
  assert.match(problems[0], /"x" has no base URL/);
});

test("a catalog provider's route takes its kind's name, unless two providers share the kind", () => {
  const one = [{ id: "a", kind: "openrouter" }];
  const two = [{ id: "a", kind: "openrouter" }, { id: "b", kind: "openrouter" }];
  assert.equal(routeName(one[0], one, catalog), "openrouter");
  assert.equal(routeName(two[0], two, catalog), "lw-a");
  assert.equal(routeName({ id: "c", kind: "custom" }, [{ id: "c", kind: "custom" }], catalog), "lw-c");
});

test("a route points at the gateway and names the gateway's key, never a provider key", () => {
  const def = definition([{ id: "or", kind: "openrouter", api: "openai", baseURL: "" }], [["or", "known/chat"]]);
  const { routes } = runtimeRoutes(def, { baseURLs: { or: "http://127.0.0.1:1/t/or" }, catalog });
  assert.deepEqual(routes, { openrouter: { displayName: "or", baseURL: "http://127.0.0.1:1/t/or", apiKeyEnv: GATEWAY_KEY_ENV } });
});

test("a model the catalog does not describe makes the route list its models and protocol", () => {
  const def = definition([{ id: "or", kind: "openrouter", api: "openai", baseURL: "" }], [["or", "known/chat"], ["or", "new/model", { contextWindow: 1000, maxOutput: 100 }]]);
  const { routes } = runtimeRoutes(def, { baseURLs: { or: "http://g/or" }, catalog });
  assert.deepEqual(routes.openrouter.models, [
    { id: "known/chat", input: ["text"] },
    { id: "new/model", contextWindow: 1000, maxTokens: 100, input: ["text"] },
  ]);
  assert.equal(routes.openrouter.api, "openai-completions");
});

test("a model the catalog serves on another protocol is called on the provider's own, with the definition's reasoning levels", () => {
  const def = definition([{ id: "or", kind: "openrouter", api: "openai", baseURL: "" }], [["or", "known/claude", { efforts: ["none", "high"] }]]);
  const { routes } = runtimeRoutes(def, { baseURLs: { or: "http://g/or" }, catalog });
  assert.equal(routes.openrouter.api, "openai-completions");
  assert.deepEqual(routes.openrouter.models, [{ id: "known/claude", input: ["text"], reasoningEfforts: { off: null, high: "high" } }]);
  // Beside a model the catalog does not describe and one it serves on the provider's protocol, all three are listed.
  const mixed = definition([{ id: "or", kind: "openrouter", api: "openai", baseURL: "" }], [["or", "known/claude"], ["or", "new/model"], ["or", "known/chat"]]);
  const listed = runtimeRoutes(mixed, { baseURLs: { or: "http://g/or" }, catalog }).routes.openrouter;
  assert.equal(listed.api, "openai-completions");
  assert.deepEqual(listed.models.map((model) => model.id), ["known/claude", "new/model", "known/chat"]);
});

test("a model's reasoning levels are declared on its route's profile, not thinking sending nothing", () => {
  assert.deepEqual(reasoningEfforts(["none", "low", "high"]), { off: null, low: "low", high: "high" });
  assert.deepEqual(reasoningEfforts(["off"]), false);
  assert.equal(reasoningEfforts(undefined), undefined);
  const def = definition([{ id: "s", kind: "scripted", api: "openai", baseURL: "http://x/v1" }], [["s", "lead", { efforts: ["low", "high"] }]]);
  assert.deepEqual(runtimeRoutes(def, { baseURLs: { s: "http://g/s" }, catalog }).routes["lw-s"].models, [{ id: "lead", input: ["text"], reasoningEfforts: { low: "low", high: "high" } }]);
  // A catalogued model listed beside an uncatalogued one keeps the catalog's levels.
  const mixed = definition([{ id: "or", kind: "openrouter", api: "openai", baseURL: "" }], [["or", "known/chat", { efforts: ["low"] }], ["or", "new/model", { efforts: ["high"] }]]);
  assert.deepEqual(runtimeRoutes(mixed, { baseURLs: { or: "http://g/or" }, catalog }).routes.openrouter.models, [
    { id: "known/chat", input: ["text"] },
    { id: "new/model", input: ["text"], reasoningEfforts: { high: "high" } },
  ]);
});

test("a provider outside the catalog lists its models with what the definition says of them", () => {
  const def = definition([{ id: "s", kind: "scripted", api: "openai", baseURL: "http://x/v1" }], [["s", "lead", { name: "Lead", contextWindow: 32000, maxOutput: 4096, input: ["text", "image"] }]]);
  const { routes, names } = runtimeRoutes(def, { baseURLs: { s: "http://g/s" }, catalog });
  assert.deepEqual(names, { s: "lw-s" });
  assert.deepEqual(routes["lw-s"], {
    displayName: "s",
    baseURL: "http://g/s",
    apiKeyEnv: GATEWAY_KEY_ENV,
    api: "openai-completions",
    models: [{ id: "lead", name: "Lead", contextWindow: 32000, maxTokens: 4096, input: ["text", "image"] }],
  });
});

test("a provider of the openai kind is called on the Responses route; every other OpenAI-compatible kind and a custom one on Chat Completions", () => {
  assert.equal(wireOf({ kind: "openai", api: "openai" }), "openai-responses");
  assert.equal(wireOf({ kind: "custom", api: "openai" }), "openai-completions");
  assert.equal(wireOf({ kind: "azure", api: "azure" }), "azure-openai-responses");
  assert.equal(wireOf({ kind: "anthropic", api: "anthropic" }), "anthropic-messages");
  for (const [kind, entry] of Object.entries(PROVIDER_KINDS)) {
    if (entry.api === "openai" && kind !== "openai") assert.equal(wireOf({ kind, api: "openai" }), "openai-completions", kind);
  }
});

test("an openai provider's route names the Responses protocol, so an uncatalogued model is served beside catalogued ones", () => {
  // The installed catalog serves every OpenAI model on Responses.
  const openaiCatalog = (kind) => (kind === "openai" ? new Map([["known-model", "openai-responses"]]) : null);
  const def = definition([{ id: "oa", kind: "openai", api: "openai", baseURL: "" }], [["oa", "known-model"], ["oa", "new-model", { efforts: ["none", "low", "high"] }]]);
  const { routes } = runtimeRoutes(def, { baseURLs: { oa: "http://g/oa" }, catalog: openaiCatalog });
  assert.equal(routes.openai.api, "openai-responses");
  assert.deepEqual(routes.openai.models, [
    { id: "known-model", input: ["text"] },
    { id: "new-model", input: ["text"], reasoningEfforts: { off: null, low: "low", high: "high" } },
  ]);
  // The gateway still sends the key as OpenAI's bearer key.
  assert.deepEqual(gatewayRoutes(def).routes, [{ id: "oa", api: "openai", baseURL: "https://api.openai.com/v1" }]);
});
