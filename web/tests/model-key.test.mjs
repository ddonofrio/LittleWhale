// A model's key: the vendor and the model id without the provider's prefixes, in lower case, as the server's list
// of models and the model settings both use it.
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { modelKey } from "../public/model-key.js";
import { harnessDefinition } from "../harness-definition.mjs";
import { normalizeHarness } from "../public/harness.js";
import { normalizeSwarm } from "../public/swarm.js";
import { startWebServer } from "../server.mjs";

test("the key drops provider prefixes and case", () => {
  const key = modelKey("Acme", "Tiny-Coder-7B");
  assert.equal(key, "Acme\ntiny-coder-7b");
  assert.equal(modelKey("Acme", "acme/Tiny-Coder-7B"), key, "an organization's prefix is dropped");
  assert.equal(modelKey("Acme", "accounts/acme/models/Tiny-Coder-7B"), key, "an account's prefix is dropped");
  assert.equal(modelKey("Acme", "TINY-CODER-7B"), key, "case is dropped");
  assert.notEqual(modelKey("Acme", "Tiny-Coder-7B-Q4"), key, "another id is another model");
  assert.notEqual(modelKey("Other", "Tiny-Coder-7B"), key, "another vendor is another model");
});

/** A provider's listing of models in the OpenAI shape, on a port of its own; resolves with its base URL and close. */
async function listing(ids) {
  const server = createServer((req, res) => {
    res.writeHead(req.url === "/v1/models" ? 200 : 404, { "content-type": "application/json" });
    res.end(JSON.stringify(req.url === "/v1/models" ? { data: ids.map((id) => ({ id })) } : {}));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return { baseURL: `http://127.0.0.1:${server.address().port}/v1`, close: () => new Promise((resolve) => server.close(resolve)) };
}

test("the server's models and the settings use one key", async (t) => {
  const home = await mkdtemp(join(tmpdir(), "littlewhale-model-key-"));
  const first = await listing(["acme/Tiny-Coder-7B"]);
  const second = await listing(["ACME/tiny-coder-7b"]);
  const web = await startWebServer({ home, port: 0 });
  t.after(async () => {
    await web.close();
    await first.close();
    await second.close();
    await rm(home, { recursive: true, force: true });
  });
  const call = async (method, path, body) => {
    const response = await fetch(web.url + path, { method, headers: body ? { "content-type": "application/json" } : {}, body: body ? JSON.stringify(body) : undefined });
    return response.json();
  };
  const providers = [];
  for (const [name, served] of [["First", first], ["Second", second]]) {
    providers.push({ ...(await call("POST", "/api/providers", { kind: "custom", api: "openai", name, baseURL: served.baseURL })), baseURL: served.baseURL, apiKey: "" });
  }

  const listed = (await call("GET", "/api/models")).vendors.flatMap((group) => group.models);
  assert.equal(listed.length, 1, "the same model served by two providers is one model");
  const [model] = listed;
  assert.deepEqual(model.providers.map((serving) => serving.modelId).sort(), ["ACME/tiny-coder-7b", "acme/Tiny-Coder-7B"]);
  assert.equal(model.key, modelKey(model.vendor, "acme/Tiny-Coder-7B"));

  await call("PUT", "/api/models/settings", { key: model.key, values: { temperature: 0.3 }, reasoning: null });
  const modelSettings = JSON.parse(await readFile(join(home, "model-settings.json"), "utf8")).models;
  const [agentId, swarmId] = ["33333333-3333-4333-8333-333333333333", "55555555-5555-4555-8555-555555555555"];
  const models = model.providers.map((serving) => ({ providerId: serving.id, modelId: serving.modelId, vendor: model.vendor, effort: null }));
  const agent = { id: agentId, name: "Agent", models, prompts: [], tools: [] };
  const swarm = { id: swarmId, ...normalizeSwarm({ name: "Alone", agents: [{ agentId, startOnLaunch: true }] }, new Set([agentId])) };
  const harness = { id: "h", ...normalizeHarness({ name: "Main", swarmIds: [swarmId], options: {}, agentOptions: {} }) };
  const { definition } = harnessDefinition({ harness, swarms: [swarm], agents: [agent], providers, prompts: new Map(), toolIds: new Map(), modelSettings });
  const resolved = definition.agents[0].models;
  assert.equal(resolved.length, 2);
  for (const [i, serving] of model.providers.entries()) {
    assert.equal(resolved[i].sampling.temperature, 0.3, `the settings saved under the listed key reach ${serving.modelId}, served by ${serving.name}`);
  }
});
