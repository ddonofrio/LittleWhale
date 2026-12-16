// How a model reasons, as the user declares it in the Models window: saved beside the model's sampling, it replaces
// what LittleWhale's tables say of the model for every reader: GET /api/models, the editors that read it, and the
// definition (harness-definition.test.mjs). A model with nothing declared is as the tables say. Every model and
// provider here is invented.
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { declaredReasoning, effortCapabilities } from "../reasoning-effort.mjs";
import { knownText, REASONING_CHOICES } from "../public/model-reasoning.js";
import { effortChoices } from "../public/reasoning-effort.js";
import { modelKey } from "../public/model-key.js";
import { startWebServer } from "../server.mjs";

const HOSTED = { id: "hosted", kind: "custom", api: "openai", name: "Hosted", baseURL: "https://models.invalid/v1", apiKey: "" };

test("a model no table knows takes no effort until the user declares that it takes one", () => {
  const known = effortCapabilities(HOSTED, "invented-model");
  assert.equal(known.supportsReasoning, false);
  assert.deepEqual(effortCapabilities(HOSTED, "invented-model", null, "effort"), {
    supportsReasoning: true,
    style: "reasoning_effort",
    alwaysOn: false,
    supportsOff: true,
    levels: ["none", "low", "medium", "high"],
    defaultEffort: null,
    providerType: known.providerType,
  });
  assert.deepEqual(effortChoices(effortCapabilities(HOSTED, "invented-model", null, "effort")).map((choice) => choice.label), ["Off", "Low", "Medium", "High"]);
});

test("a model declared not to reason takes no effort, whatever the tables say of it", () => {
  assert.equal(effortCapabilities({ kind: "openai" }, "gpt-5.1").supportsReasoning, true);
  assert.equal(effortCapabilities({ kind: "openai" }, "gpt-5.1", null, "none").supportsReasoning, false);
});

test("the declaration is read from the saved settings under the model's key, and only a declaration counts", () => {
  const settings = { [modelKey("Invented", "invented-model")]: { sampling: { temperature: 0.5 }, reasoning: "effort" }, [modelKey("Invented", "plain")]: { sampling: { temperature: 0.5 } } };
  assert.equal(declaredReasoning(settings, "Invented", "acme/Invented-Model"), "effort", "the key drops the provider's prefix and case");
  assert.equal(declaredReasoning(settings, "Invented", "plain"), null);
  assert.equal(declaredReasoning(settings, "Other", "invented-model"), null);
  assert.equal(declaredReasoning({}, "Invented", "invented-model"), null);
});

test("the window says what LittleWhale knows of the model, and offers that, an effort, or no reasoning", () => {
  assert.deepEqual(REASONING_CHOICES.map((choice) => [choice.value, choice.label]), [
    ["", "As LittleWhale knows it"],
    ["effort", "Takes an effort: Off, Low, Medium, High"],
    ["none", "Does not reason"],
  ]);
  const levels = effortCapabilities({ kind: "openai" }, "gpt-5.1");
  const none = effortCapabilities(HOSTED, "invented-model");
  const always = { ...none, supportsReasoning: true, alwaysOn: true };
  const toggled = { ...none, supportsReasoning: true, supportsOff: true };
  const one = (effort) => [{ providerName: "Hosted", modelId: "invented-model", effort }];
  assert.equal(knownText(one(levels)), "Known: Off, Low, Medium, High");
  assert.equal(knownText(one(none)), "No reasoning known");
  assert.equal(knownText(one(always)), "Known: always on");
  assert.equal(knownText(one(toggled)), "Known: thinking on or off");
  assert.equal(knownText([{ providerName: "First", modelId: "a", effort: levels }, { providerName: "Second", modelId: "b", effort: levels }]), "Known: Off, Low, Medium, High", "the same at every provider is said once");
  assert.equal(knownText([{ providerName: "First", modelId: "a", effort: levels }, { providerName: "Second", modelId: "b", effort: none }]), "Known: Off, Low, Medium, High at First; no reasoning known at Second");
});

/** A provider's listing of models in the OpenAI shape, on a port of its own; resolves with its base URL and close. */
async function listing(ids) {
  const server = createServer((req, res) => {
    res.writeHead(req.url === "/v1/models" ? 200 : 404, { "content-type": "application/json" });
    res.end(JSON.stringify(req.url === "/v1/models" ? { data: ids.map((id) => ({ id, owned_by: "invented" })) } : {}));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return { baseURL: `http://127.0.0.1:${server.address().port}/v1`, close: () => new Promise((resolve) => server.close(resolve)) };
}

test("a declaration is saved beside the sampling, read back, offered by GET /api/models, and cleared", async (t) => {
  const home = await mkdtemp(join(tmpdir(), "littlewhale-declared-reasoning-"));
  const served = await listing(["invented-declared", "invented-plain"]);
  const web = await startWebServer({ home, port: 0 });
  t.after(async () => {
    await web.close();
    await served.close();
    await rm(home, { recursive: true, force: true });
  });
  const call = async (method, path, body) => {
    const response = await fetch(web.url + path, { method, headers: body ? { "content-type": "application/json" } : {}, body: body ? JSON.stringify(body) : undefined });
    return { status: response.status, body: await response.json() };
  };
  await call("POST", "/api/providers", { kind: "custom", api: "openai", name: "Invented", baseURL: served.baseURL });
  const models = async () => Object.fromEntries((await call("GET", "/api/models")).body.vendors.flatMap((group) => group.models).map((model) => [model.providers[0].modelId, model]));
  const before = await models();
  const declared = before["invented-declared"];
  for (const model of Object.values(before)) {
    assert.equal(model.providers[0].effort.supportsReasoning, false, "nothing declared: as the tables say");
    assert.deepEqual(model.providers[0].knownEffort, model.providers[0].effort);
  }
  const settingsOf = async () => JSON.parse(await readFile(join(home, "model-settings.json"), "utf8")).models;
  const query = `/api/models/settings?${new URLSearchParams({ key: declared.key, id: "invented-declared" })}`;

  // Declared alone, then beside a sampling value: both live under the model's key.
  assert.equal((await call("PUT", "/api/models/settings", { key: declared.key, values: {}, reasoning: "effort" })).status, 200);
  assert.deepEqual(await settingsOf(), { [declared.key]: { reasoning: "effort" } });
  await call("PUT", "/api/models/settings", { key: declared.key, values: { temperature: 0.4 }, reasoning: "effort" });
  assert.deepEqual(await settingsOf(), { [declared.key]: { sampling: { temperature: 0.4 }, reasoning: "effort" } });
  const read = (await call("GET", query)).body;
  assert.deepEqual([read.saved, read.reasoning], [{ temperature: 0.4 }, "effort"]);

  const after = await models();
  const offer = after["invented-declared"].providers[0];
  assert.deepEqual([offer.effort.supportsReasoning, offer.effort.levels, offer.effort.defaultEffort], [true, ["none", "low", "medium", "high"], null]);
  assert.equal(offer.knownEffort.supportsReasoning, false, "what the tables say is still told, for the window");
  assert.equal(after["invented-declared"].customized, true);
  assert.deepEqual(after["invented-plain"].providers[0].effort, before["invented-plain"].providers[0].effort, "another model is as before");
  assert.equal(after["invented-plain"].customized, false);

  // Declared not to reason; then cleared, with the sampling: the model's key goes.
  await call("PUT", "/api/models/settings", { key: declared.key, values: {}, reasoning: "none" });
  assert.deepEqual(await settingsOf(), { [declared.key]: { reasoning: "none" } });
  await call("PUT", "/api/models/settings", { key: declared.key, values: {}, reasoning: null });
  assert.deepEqual(await settingsOf(), {});
  assert.deepEqual([(await call("GET", query)).body.saved, (await call("GET", query)).body.reasoning], [null, null]);
  assert.deepEqual((await models())["invented-declared"].providers[0].effort, before["invented-declared"].providers[0].effort);

  // A declaration that is none of these, or none at all, is refused.
  for (const reasoning of ["high", undefined]) {
    const refused = await call("PUT", "/api/models/settings", { key: declared.key, values: {}, ...(reasoning === undefined ? {} : { reasoning }) });
    assert.equal(refused.status, 400, String(reasoning));
  }
});
