import assert from "node:assert/strict";
import { test } from "node:test";
import { problemsOfFeature } from "../../definition/options.mjs";
import feature, { PLUGIN } from "./feature.mjs";
import { KEY_MASKED_NOTE, providerKeysTransform } from "./gateway.mjs";
import { COMMON_PATTERNS, MASK, UNSLOTH_PATTERNS } from "./rule.mjs";

test("the secret-redaction feature is a sound declaration", () => {
  assert.deepEqual(problemsOfFeature(feature), []);
});

test("littlewhale and unsloth mask, with their own patterns; deepseek and kilo do not", () => {
  const [on, patterns] = feature.options;
  assert.deepEqual(on.presets, { littlewhale: true, deepseek: false, kilo: false, unsloth: true });
  assert.deepEqual(patterns.presets, { littlewhale: COMMON_PATTERNS, deepseek: [], kilo: [], unsloth: UNSLOTH_PATTERNS });
});

test("compile mounts the plugin and the gateway transform when on, and nothing when off", () => {
  assert.deepEqual(feature.compile({ options: { redactSecrets: false, redactPatterns: ["x"] } }), {});
  assert.deepEqual(feature.compile({ options: { redactSecrets: true, redactPatterns: ["x+"] } }), {
    root: [{ id: "littlewhale-secret-redaction", name: PLUGIN, config: { patterns: ["x+"] } }],
    gateway: [providerKeysTransform],
    notes: [],
  });
});

test("compile notes a pattern that is not a regular expression", () => {
  assert.equal(feature.compile({ options: { redactSecrets: true, redactPatterns: ["("] } }).notes.length, 1);
});

test("the gateway transform masks the node's keys in a request and notes it once", () => {
  const notes = [];
  const context = { note: (text) => notes.push(text) };
  Object.defineProperty(context, "keys", { value: ["sk-node-key-1"], enumerable: false });
  assert.equal(providerKeysTransform.applies(context), true);
  const body = providerKeysTransform.request({ messages: [{ role: "tool", content: "sk-node-key-1" }] }, context);
  assert.equal(body.messages[0].content, MASK);
  assert.deepEqual(notes, [KEY_MASKED_NOTE]);
  assert.equal(providerKeysTransform.applies({ keys: [] }), false);
});
