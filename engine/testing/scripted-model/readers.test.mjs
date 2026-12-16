// The readers tests use to look into a recorded chat request.
import assert from "node:assert/strict";
import { test } from "node:test";
import { lastUserText, systemText, toolNames, toolResults } from "./readers.mjs";

const request = {
  body: {
    messages: [
      { role: "system", content: "You are Coder." },
      { role: "developer", content: [{ type: "text", text: "Be brief." }] },
      { role: "user", content: "First." },
      { role: "assistant", content: null, tool_calls: [{ id: "c1", type: "function", function: { name: "read", arguments: "{}" } }] },
      { role: "tool", tool_call_id: "c1", content: "file text" },
      { role: "tool", tool_call_id: "c2", content: [{ type: "text", text: "a" }, { type: "text", text: "b" }] },
      { role: "user", content: [{ type: "text", text: "Second" }, { type: "image_url", image_url: { url: "data:" } }, { type: "text", text: "part." }] },
    ],
    tools: [{ type: "function", function: { name: "read" } }, { type: "function", function: { name: "write" } }],
  },
};

test("lastUserText is the text of the last user message", () => {
  assert.equal(lastUserText(request), "Second\npart.");
  assert.equal(lastUserText({ body: { messages: [] } }), "");
});

test("toolResults lists each tool message with its call id and text", () => {
  assert.deepEqual(toolResults(request), [{ id: "c1", text: "file text" }, { id: "c2", text: "a\nb" }]);
});

test("toolNames lists the tools the request offers", () => {
  assert.deepEqual(toolNames(request), ["read", "write"]);
  assert.deepEqual(toolNames({ body: {} }), []);
});

test("systemText joins the system and developer messages", () => {
  assert.equal(systemText(request), "You are Coder.\n\nBe brief.");
});

test("the readers take a body with no messages", () => {
  assert.equal(lastUserText({ body: null }), "");
  assert.deepEqual(toolResults({ body: "text" }), []);
  assert.equal(systemText({ body: {} }), "");
});

test("the readers read a Responses request's input and its function tools", () => {
  const responses = {
    body: {
      input: [
        { role: "developer", content: "You are Coder." },
        { role: "user", content: [{ type: "input_text", text: "First." }] },
        { type: "function_call", call_id: "c1", name: "read", arguments: "{}" },
        { type: "function_call_output", call_id: "c1", output: "file text" },
        { role: "user", content: [{ type: "input_text", text: "Second" }, { type: "input_image", image_url: "data:" }] },
      ],
      tools: [{ type: "function", name: "read" }, { type: "function", name: "write" }],
    },
  };
  assert.equal(lastUserText(responses), "Second");
  assert.equal(systemText(responses), "You are Coder.");
  assert.deepEqual(toolResults(responses), [{ id: "c1", text: "file text" }]);
  assert.deepEqual(toolNames(responses), ["read", "write"]);
});
