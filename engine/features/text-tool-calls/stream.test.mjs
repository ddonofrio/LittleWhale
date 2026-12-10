// The stream holder: prose goes out as it comes, markup waits, and the calls come out at the end.
import assert from "node:assert/strict";
import { test } from "node:test";
import { createHolder, MAX_PARTIAL } from "./stream.mjs";

const holder = (names = ["read", "bash"]) => createHolder({ offered: new Set(names), markerless: names.filter((name) => name !== "bash") });

/** Feeds `text` in pieces of `size` and returns what went out, and the end. */
function run(text, size = 4, names) {
  const h = holder(names);
  let out = "";
  for (let i = 0; i < text.length; i += size) out += h.feed(text.slice(i, i + size));
  return { out, end: h.finish() };
}

test("prose with no marker goes out as it comes", () => {
  const h = holder();
  assert.equal(h.feed("Hello there, "), "Hello there,");
  assert.equal(h.feed("friend. "), " friend.");
  assert.deepEqual(h.finish().calls, []);
});

test("a call's markup is held, and the call and the prose before it come out at the end", () => {
  const { out, end } = run('Looking.\n<tool_call>{"name": "read", "arguments": {"file_path": "a"}}</tool_call>');
  assert.equal(out, "Looking.");
  assert.equal(end.calls.length, 1);
  assert.equal(end.calls[0].name, "read");
  assert.equal(end.rest, "");
});

test("a partial marker at the end of a piece waits for the next", () => {
  const h = holder();
  assert.equal(h.feed("Text <tool_"), "Text");
  assert.equal(h.feed("box is fine."), " <tool_box is fine.");
});

test("an unknown tool's call goes out at the end as text", () => {
  const text = '<tool_call>{"name": "write", "arguments": {}}</tool_call>';
  const { out, end } = run(text);
  assert.equal(out, "");
  assert.deepEqual(end.calls, []);
  assert.equal(end.rest, text);
});

test("NAME[ARGS] is held only for a name a markerless form may call", () => {
  assert.equal(holder().feed("x bash[ARGS]{} y and more"), "x bash[ARGS]{} y and more");
  assert.equal(holder().feed("x read[ARGS]{} y"), "x");
});

test("a marker in inline code is not held", () => {
  assert.equal(holder().feed("Write `<tool_call>` then go on."), "Write `<tool_call>` then go on.");
});

test("flush gives back everything held, unparsed", () => {
  const h = holder();
  h.feed('<tool_call>{"name": "read"');
  assert.equal(h.flush(), '<tool_call>{"name": "read"');
});

test("the partial-marker hold is bounded", () => {
  assert.ok(MAX_PARTIAL >= "<|tool_calls_section_begin|>".length);
});
