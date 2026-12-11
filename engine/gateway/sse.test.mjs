// The server-sent events reader and writer: lines, fields, comments, line endings, and pieces cut anywhere.
import assert from "node:assert/strict";
import { test } from "node:test";
import { DONE, createEventReader, formatComment, formatData, formatEvent } from "./sse.mjs";

/** Every item a reader gives for `pieces`, pushed one by one, and at the end. */
function readAll(pieces) {
  const reader = createEventReader();
  const items = [];
  for (const piece of pieces) items.push(...reader.push(piece));
  items.push(...reader.end());
  return items;
}

test("a data line ended by a blank line is one event", () => {
  assert.deepEqual(readAll(['data: {"a":1}\n\n']), [{ type: "event", event: null, data: '{"a":1}', id: null, retry: null }]);
});

test("several data lines of one event are joined by new lines", () => {
  assert.deepEqual(readAll(["data: one\ndata: two\ndata:three\n\n"]).map((item) => item.data), ["one\ntwo\nthree"]);
});

test("the event name, id, and retry fields are read", () => {
  assert.deepEqual(readAll(["event: ping\nid: 7\nretry: 1000\ndata: x\n\n"]), [{ type: "event", event: "ping", data: "x", id: "7", retry: 1000 }]);
});

test("comments are given as comments, with their text after the colon", () => {
  assert.deepEqual(readAll([": OPENROUTER PROCESSING\n\ndata: x\n\n"]), [
    { type: "comment", text: " OPENROUTER PROCESSING" },
    { type: "event", event: null, data: "x", id: null, retry: null },
  ]);
});

test("CRLF and CR end lines as LF does", () => {
  assert.deepEqual(readAll(["data: a\r\n\r\ndata: b\r\rdata: c\n\n"]).map((item) => item.data), ["a", "b", "c"]);
});

test("a CRLF cut between two pieces is one line ending", () => {
  assert.deepEqual(readAll(["data: a\r", "\ndata: b\r", "\n\r", "\n"]).map((item) => item.data), ["a\nb"]);
});

test("an event cut at every character reads the same as whole", () => {
  const text = 'data: {"choices":[{"delta":{"content":"héllo"}}]}\r\n\r\n: keep\n\ndata: [DONE]\n\n';
  assert.deepEqual(readAll([...text]), readAll([text]));
  assert.deepEqual(readAll([text]).map((item) => item.type), ["event", "comment", "event"]);
});

test("bytes are decoded as UTF-8 even when a character is cut between pieces", () => {
  const bytes = Buffer.from("data: é\n\n", "utf8");
  const cut = bytes.indexOf(0xc3) + 1;
  assert.deepEqual(readAll([bytes.subarray(0, cut), bytes.subarray(cut)]).map((item) => item.data), ["é"]);
});

test("a byte order mark at the start is skipped", () => {
  assert.deepEqual(readAll(["﻿data: x\n\n"]).map((item) => item.data), ["x"]);
});

test("a blank line with no data before it gives no event", () => {
  assert.deepEqual(readAll(["\n\nevent: lone\n\n"]), []);
});

test("an event the provider did not end with a blank line is given at the end", () => {
  assert.deepEqual(readAll(["data: last"]).map((item) => item.data), ["last"]);
});

test("unknown fields are ignored, and a field with no colon has an empty value", () => {
  assert.deepEqual(readAll(["foo: bar\ndata\ndata: x\n\n"]).map((item) => item.data), ["\nx"]);
});

test("the writer writes a payload as one data line", () => {
  assert.equal(formatData({ a: 1 }), 'data: {"a":1}\n\n');
  assert.equal(DONE, "data: [DONE]\n\n");
});

test("the writer writes multi-line data and fields so the reader reads them back", () => {
  const event = { type: "event", event: "message", data: "one\ntwo", id: "3", retry: 500 };
  assert.equal(formatEvent(event), "event: message\nid: 3\nretry: 500\ndata: one\ndata: two\n\n");
  assert.deepEqual(readAll([formatEvent(event)]), [event]);
});

test("the writer writes comments as the reader read them", () => {
  assert.equal(formatComment(" keep"), ": keep\n\n");
  assert.deepEqual(readAll([formatComment(" keep")]), [{ type: "comment", text: " keep" }]);
});
