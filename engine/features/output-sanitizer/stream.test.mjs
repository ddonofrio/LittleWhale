import assert from "node:assert/strict";
import { test } from "node:test";
import { usableRules } from "./rules.mjs";
import { sanitizingStage } from "./stream.mjs";

const rule = (where, match, replace = "", tool = "") => ({ where, tool, match, replace });

/** Every chunk through a stage, and the applications it reported. */
function run(rules, chunks) {
  const applications = [];
  const stage = sanitizingStage(usableRules(rules), (application) => applications.push(application));
  const out = [...chunks.flatMap((chunk) => stage.push(chunk)), ...stage.end()];
  return { out, applications };
}

const text = (index, value) => ({ type: "text-delta", index, text: value });
const start = (index, blockType) => ({ type: "block-start", index, blockType });
const finish = { type: "finish", reason: { kind: "stop" }, replayState: { response: {} } };

test("a held text block is sent once whole and cleaned, its block-end carrying the clean text", () => {
  const { out, applications } = run([rule("text", "<\\|im_end\\|>")], [
    start(0, "text"),
    text(0, "Done.<|im_"),
    text(0, "end|>"),
    { type: "block-end", index: 0, block: { type: "text", text: "Done.<|im_end|>" } },
    { type: "usage", usage: { inputTokens: 1 } },
    finish,
  ]);
  assert.deepEqual(out, [
    start(0, "text"),
    text(0, "Done."),
    { type: "block-end", index: 0, block: { type: "text", text: "Done." } },
    { type: "usage", usage: { inputTokens: 1 } },
    { type: "finish", reason: { kind: "stop" } },
  ]);
  assert.equal(applications.length, 1);
});

test("a stream of deltas only is cleaned at its finish", () => {
  const { out } = run([rule("text", "x")], [text(0, "axb"), text(0, "x"), finish]);
  assert.deepEqual(out, [text(0, "ab"), { type: "finish", reason: { kind: "stop" } }]);
});

test("a tool call's name and arguments are sent once whole and cleaned", () => {
  const { out, applications } = run([rule("tool-name", "^functions\\."), rule("tool-arguments", "\"path\"", "\"file_path\"", "write")], [
    start(0, "tool-call"),
    { type: "tool-call-delta", index: 0, id: "c1", name: "functions.write", argumentsDelta: "{\"pa" },
    { type: "tool-call-delta", index: 0, id: "c1", argumentsDelta: "th\":\"a\"}" },
    { type: "block-end", index: 0, block: { type: "tool-call", id: "c1", name: "functions.write", arguments: "{\"path\":\"a\"}" } },
    finish,
  ]);
  assert.deepEqual(out.slice(0, 3), [
    start(0, "tool-call"),
    { type: "tool-call-delta", index: 0, id: "c1", name: "write", argumentsDelta: "{\"file_path\":\"a\"}" },
    { type: "block-end", index: 0, block: { type: "tool-call", id: "c1", name: "write", arguments: "{\"file_path\":\"a\"}" } },
  ]);
  assert.deepEqual(applications.map((item) => item.where), ["tool-name", "tool-arguments"]);
});

test("what follows a held block waits for it, so the order is kept", () => {
  const { out } = run([rule("text", "x")], [text(0, "x1"), { type: "reasoning-delta", index: 1, text: "think" }, text(0, "x2"), finish]);
  assert.deepEqual(out, [text(0, "12"), { type: "reasoning-delta", index: 1, text: "think" }, { type: "finish", reason: { kind: "stop" } }]);
});

test("blocks no rule cleans stream as they come, and the finish keeps its replay when nothing changed", () => {
  const stage = sanitizingStage(usableRules([rule("tool-name", "x")]), () => {});
  assert.deepEqual(stage.push(text(0, "Hi")), [text(0, "Hi")]);
  assert.deepEqual(stage.push(finish), [finish]);
  assert.deepEqual(stage.end(), []);
});

test("a stream that ends without a finish sends what it held", () => {
  const { out } = run([rule("text", "x")], [text(0, "axb")]);
  assert.deepEqual(out, [text(0, "ab")]);
});
