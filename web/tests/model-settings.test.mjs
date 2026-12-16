// A model's sampling settings: what Unsloth Studio recommends for it, what the Models window shows and saves, what
// the server keeps, and what the definition sends. A field nothing recommends has no default: it is sent only when
// the user typed a value for it, and otherwise the provider keeps its own.
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { samplingOf } from "../harness-definition.mjs";
import { defaultText, sourceText, startValue, valuesToSave } from "../public/model-sampling.js";
import { startWebServer } from "../server.mjs";
import { SAMPLING_FIELDS, unslothSampling } from "../unsloth-sampling.mjs";

/** The values a user would type, by field key, as the window reads them (null for an empty field). */
const typed = (values) => Object.fromEntries(SAMPLING_FIELDS.map((field) => [field.key, values[field.key] ?? null]));

test("a model with no recommendation of its own or of its family has no defaults", () => {
  assert.deepEqual(unslothSampling("plain-model"), { values: {}, source: { kind: "default" } });
  assert.deepEqual(samplingOf("plain-model"), {});
});

test("a family's recommendation holds only the fields the family gives", () => {
  const { values, source } = unslothSampling("qwen2.5-coder:7b");
  assert.deepEqual(source, { kind: "family", family: "qwen2.5-coder" });
  assert.deepEqual(values, { temperature: 1.5, top_p: 0.95, top_k: -1, min_p: 0.1 });
});

test("a model's own file is read first, then its family, and nothing else", () => {
  const { values, source } = unslothSampling("unsloth/LFM2-1.2B");
  assert.equal(source.kind, "model");
  assert.equal(values.temperature, 0.3);
  assert.equal(values.min_p, 0.15);
  assert.equal("presence_penalty" in values, false);
});

test("the window shows a field with no default empty, and says the provider's own value applies", () => {
  const [temperature] = SAMPLING_FIELDS;
  assert.equal(startValue(temperature, {}, null), "");
  assert.equal(startValue(temperature, {}, { temperature: 0.4 }), "0.4");
  assert.equal(startValue(temperature, { temperature: 0.6 }, null), "0.6");
  assert.equal(defaultText(undefined), "No default: the provider's own");
  assert.equal(defaultText(0.6), "Default: 0.6");
  assert.equal(sourceText({ kind: "default" }), "There is no recommendation for this model; an empty field leaves the provider's own value.");
  assert.equal(sourceText({ kind: "family", family: "qwen3" }), "Defaults recommended for the qwen3 family.");
});

test("the window saves every value typed for a field with no default, and drops one equal to a default", () => {
  const four = { temperature: 0.7, top_p: 0.95, min_p: 0.01, presence_penalty: 0 };
  assert.deepEqual(valuesToSave(SAMPLING_FIELDS, typed(four), {}), four);
  assert.deepEqual(valuesToSave(SAMPLING_FIELDS, typed({}), {}), {});
  const family = unslothSampling("qwen2.5-coder:7b").values;
  assert.deepEqual(valuesToSave(SAMPLING_FIELDS, typed({ ...family, presence_penalty: 0 }), family), { presence_penalty: 0 });
  assert.deepEqual(valuesToSave(SAMPLING_FIELDS, typed({ ...family, temperature: 1 }), family), { temperature: 1 });
});

test("values saved for a model with no recommendation are kept as given and sent; clearing them sends nothing", async (t) => {
  const home = await mkdtemp(join(tmpdir(), "littlewhale-model-settings-"));
  const web = await startWebServer({ home, port: 0 });
  t.after(async () => {
    await web.close();
    await rm(home, { recursive: true, force: true });
  });
  const call = async (method, path, body) => {
    const response = await fetch(web.url + path, { method, headers: body ? { "content-type": "application/json" } : {}, body: body ? JSON.stringify(body) : undefined });
    return response.json();
  };
  const key = "Other\nplain-model";
  const query = `/api/models/settings?${new URLSearchParams({ key, id: "plain-model" })}`;
  assert.deepEqual(await call("GET", query), { fields: SAMPLING_FIELDS, defaults: {}, source: { kind: "default" }, saved: null, reasoning: null });

  const four = { temperature: 0.7, top_p: 0.95, min_p: 0.01, presence_penalty: 0 };
  await call("PUT", "/api/models/settings", { key, values: four, reasoning: null });
  assert.deepEqual(JSON.parse(await readFile(join(home, "model-settings.json"), "utf8")).models[key], { sampling: four });
  assert.deepEqual((await call("GET", query)).saved, four);
  assert.deepEqual(samplingOf("plain-model", four), { temperature: 0.7, topP: 0.95, minP: 0.01, presencePenalty: 0 });

  await call("PUT", "/api/models/settings", { key, values: {}, reasoning: null });
  assert.equal(JSON.parse(await readFile(join(home, "model-settings.json"), "utf8")).models[key], undefined);
  assert.equal((await call("GET", query)).saved, null);
});
