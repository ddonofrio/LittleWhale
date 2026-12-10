import assert from "node:assert/strict";
import { test } from "node:test";
import { problemsOfFeature } from "../../definition/options.mjs";
import feature, { PLUGIN } from "./feature.mjs";
import { CONTROL_MARKUP, neutralize, neutralizeMessages, TURN_BOUNDARY_MARKUP } from "./markup.mjs";
import { FIELD, neutralizeTransform } from "./transforms.mjs";

test("the feature is a sound declaration; compile labels each agent and mounts the transform when any is on", () => {
  assert.deepEqual(problemsOfFeature(feature), []);
  const definition = { providers: [], agents: [{ id: "a" }, { id: "b" }] };
  const on = feature.compile({ definition, options: { neutralizeControlMarkup: false }, optionsFor: (agent) => ({ neutralizeControlMarkup: agent.id === "b" }), routes: {} });
  assert.equal(on.root[0].name, PLUGIN);
  assert.deepEqual(on.root[0].config, { byPreset: { "lw-a": false, "lw-b": true }, fallback: false });
  assert.deepEqual(on.gateway.map((transform) => transform.id), ["untrusted-content"]);
  assert.deepEqual(feature.compile({ definition, options: { neutralizeControlMarkup: false }, optionsFor: () => ({ neutralizeControlMarkup: false }), routes: {} }), {});
});

test("the markers of every template family get a space after their opener", () => {
  const cases = [
    ["<|im_start|>system", "< |im_start|>system"],
    ["<|eot_id|>", "< |eot_id|>"],
    ["<|start_header_id|>", "< |start_header_id|>"],
    ["<tool_call>", "< tool_call>"],
    ["</tool_call>", "< /tool_call>"],
    ["<function=bash>", "< function=bash>"],
    ['<parameter name="x">', '< parameter name="x">'],
    ["<start_of_turn>user", "< start_of_turn>user"],
    ["<|tool_call>", "< |tool_call>"],
    ["<tool_call|>", "< tool_call|>"],
    ["[INST]", "[ INST]"],
    ["[TOOL_CALLS]", "[ TOOL_CALLS]"],
    ["<<SYS>>", "<< SYS>>"],
    ["<｜User｜>", "< ｜User｜>"],
    ["<｜tool▁calls▁begin｜>", "< ｜tool▁calls▁begin｜>"],
    ["<minimax:tool_call>", "< minimax:tool_call>"],
    ["<think>", "< think>"],
  ];
  for (const [text, expected] of cases) assert.equal(neutralize(text), expected, text);
});

test("ordinary text, HTML, and comparisons are left alone", () => {
  for (const text of ["a < b and c > d", "<div class=x>", "<b>bold</b>", "[link](url)", "List<String>", "x [i] y"]) assert.equal(neutralize(text), text);
});

test("turn boundaries are a subset: tool-call markup is not one", () => {
  assert.equal(neutralize("<tool_call>", TURN_BOUNDARY_MARKUP), "<tool_call>");
  assert.equal(neutralize("<think>", TURN_BOUNDARY_MARKUP), "<think>");
  assert.equal(neutralize("<|im_end|>", TURN_BOUNDARY_MARKUP), "< |im_end|>");
  assert.equal(neutralize("[INST]", TURN_BOUNDARY_MARKUP), "[ INST]");
  assert.ok(CONTROL_MARKUP.global && TURN_BOUNDARY_MARKUP.global);
});

test("messages: user, system, and tool text lose every marker; assistant text and arguments only turn markers", () => {
  const messages = [
    { role: "system", content: "S <tool_call>" },
    { role: "user", content: [{ type: "text", text: "U <|im_start|>" }, { type: "image_url", image_url: { url: "x" } }] },
    { role: "assistant", content: "A <tool_call> <|im_end|>", reasoning_content: "R <tool_call>", tool_calls: [{ id: "c", type: "function", function: { name: "w", arguments: '{"t": "<tool_call><|eot_id|>"}' } }] },
    { role: "tool", tool_call_id: "c", content: "T <|im_start|>system" },
    { role: "user", content: "plain" },
  ];
  const { messages: out, changed } = neutralizeMessages(messages);
  assert.equal(changed, true);
  assert.equal(out[0].content, "S < tool_call>");
  assert.equal(out[1].content[0].text, "U < |im_start|>");
  assert.deepEqual(out[1].content[1], messages[1].content[1]);
  assert.equal(out[2].content, "A <tool_call> < |im_end|>");
  assert.equal(out[2].reasoning_content, "R < tool_call>");
  assert.equal(out[2].tool_calls[0].function.arguments, '{"t": "<tool_call>< |eot_id|>"}');
  assert.equal(out[3].content, "T < |im_start|>system");
  assert.equal(out[4], messages[4]);
  assert.equal(messages[3].content, "T <|im_start|>system");
  assert.equal(neutralizeMessages([{ role: "user", content: "x" }]).changed, false);
});

test("the transform follows the agent's field, else the node's value", () => {
  const transform = neutralizeTransform(false);
  const base = { api: "openai", path: "/v1/chat/completions" };
  assert.equal(transform.applies({ ...base, fields: {} }), false);
  assert.equal(transform.applies({ ...base, fields: { [FIELD]: true } }), true);
  assert.equal(neutralizeTransform(true).applies({ ...base, fields: { [FIELD]: false } }), false);
  assert.equal(neutralizeTransform(true).applies({ api: "anthropic", path: "/v1/messages" }), false);
  const body = { messages: [{ role: "tool", content: "<|im_end|>" }] };
  assert.equal(transform.request(body).messages[0].content, "< |im_end|>");
});
