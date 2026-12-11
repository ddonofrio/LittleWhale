import assert from "node:assert/strict";
import { test } from "node:test";
import { problemsOfFeature } from "../../definition/options.mjs";
import feature, { PLUGIN } from "./feature.mjs";
import { agentModels, modelEntry } from "./agent-models.mjs";
import { refusedAddress, refusedText, renameTokenField, tokenFieldRefit } from "./rule.mjs";
import { tokenFieldTransform } from "./transforms.mjs";

test("the feature is a sound declaration; compile mounts the plugin and the transform, and refuses metadata hosts", () => {
  assert.deepEqual(problemsOfFeature(feature), []);
  const out = feature.compile({ definition: { providers: [{ id: "local", baseURL: "http://127.0.0.1:8080/v1" }] } });
  assert.equal(out.root[0].name, PLUGIN);
  assert.deepEqual(out.gateway, [tokenFieldTransform]);
  assert.throws(() => feature.compile({ definition: { providers: [{ id: "x", baseURL: "http://169.254.169.254/latest" }] } }), { message: refusedText("x", refusedAddress("http://169.254.169.254/")) });
});

test("metadata hosts are refused; other hosts are not", () => {
  assert.match(refusedAddress("http://169.254.169.254/v1"), /cloud metadata service/);
  assert.match(refusedAddress("http://metadata.google.internal/"), /cloud metadata service/);
  assert.match(refusedAddress("http://[fd00:ec2::254]/"), /cloud metadata service/);
  assert.equal(refusedAddress("http://localhost:11434/v1"), null);
  assert.equal(refusedAddress("not a url"), null);
});

test("a 400 rejecting the output cap's name gives the other name", () => {
  assert.equal(tokenFieldRefit({ status: 400, message: "Unsupported parameter: 'max_tokens' is not supported with this model. Use 'max_completion_tokens' instead." }), "max_completion_tokens");
  assert.equal(tokenFieldRefit({ status: 400, message: "Unrecognized request argument supplied: max_completion_tokens" }), "max_tokens");
  assert.equal(tokenFieldRefit({ status: 500, message: "max_tokens is not supported" }), null);
  assert.equal(tokenFieldRefit({ status: 400, message: "Bad field." }), null);
});

test("the cap is renamed only when the other name is sent", () => {
  assert.deepEqual(renameTokenField({ max_tokens: 5 }, "max_completion_tokens"), { max_completion_tokens: 5 });
  assert.deepEqual(renameTokenField({ max_completion_tokens: 5 }, "max_tokens"), { max_tokens: 5 });
  assert.deepEqual(renameTokenField({ max_tokens: 5 }, "max_tokens"), { max_tokens: 5 });
  assert.deepEqual(renameTokenField({}, "max_tokens"), {});
});

test("each agent's models are found by route and model", () => {
  const table = agentModels({ agents: [{ id: "a", models: [{ providerId: "p", modelId: "m1", sampling: { topK: 3 } }, { providerId: "q", modelId: "m2" }] }] }, { p: "lw-p" });
  assert.deepEqual(table["lw-a"].map((entry) => entry.model), ["m1"]);
  assert.equal(modelEntry(table, "lw-a", "lw-p", "m1").index, 0);
  assert.equal(modelEntry(table, undefined, "lw-p", "m1").entry.sampling.topK, 3);
  assert.equal(modelEntry(table, "lw-a", "lw-p", "nope"), null);
});
