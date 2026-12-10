import assert from "node:assert/strict";
import { test } from "node:test";
import { createLineReader, createPeer, formatLine, kindOf, MAX_LINE } from "./framing.mjs";

test("a value is written as one line of JSON", () => {
  assert.equal(formatLine({ text: "a\nb" }), '{"text":"a\\nb"}\n');
});

test("lines split across chunks are read as whole values, in order", () => {
  const values = [];
  const reader = createLineReader((value) => values.push(value));
  reader.push('{"a":');
  reader.push('1}\n{"b"');
  reader.push(":2}\n");
  assert.deepEqual(values, [{ a: 1 }, { b: 2 }]);
});

test("a line that is not JSON is skipped and reported", () => {
  const values = [];
  const bad = [];
  const reader = createLineReader((value) => values.push(value), (line) => bad.push(line));
  reader.push('not json\n{"ok":true}\n\n');
  assert.deepEqual(values, [{ ok: true }]);
  assert.deepEqual(bad, ["not json"]);
});

test("the last line without a newline is read at the end", () => {
  const values = [];
  const reader = createLineReader((value) => values.push(value));
  reader.push('{"last":1}');
  assert.deepEqual(values, []);
  reader.end();
  assert.deepEqual(values, [{ last: 1 }]);
});

test("a line past the limit is refused", () => {
  const reader = createLineReader(() => {});
  assert.throws(() => reader.push("x".repeat(MAX_LINE + 1)), /longer than/);
});

test("messages are told apart by their fields", () => {
  assert.equal(kindOf({ hello: { token: "t", node: "n", pid: 1 } }), "hello");
  assert.equal(kindOf({ hello: { token: "t" } }), null);
  assert.equal(kindOf({ welcome: {} }), "welcome");
  assert.equal(kindOf({ id: 1, method: "ping", params: {} }), "request");
  assert.equal(kindOf({ id: 1, result: null }), "response");
  assert.equal(kindOf({ id: 1, error: { code: "X", message: "no" } }), "response");
  assert.equal(kindOf({ method: "stream", params: {} }), "notification");
  assert.equal(kindOf([1]), null);
  assert.equal(kindOf("text"), null);
});

/** Two peers wired to each other through line readers. */
function pair(handlersA = {}, handlersB = {}) {
  let a;
  let b;
  const toB = createLineReader((value) => b.receive(value));
  const toA = createLineReader((value) => a.receive(value));
  a = createPeer((line) => queueMicrotask(() => toB.push(line)), handlersA);
  b = createPeer((line) => queueMicrotask(() => toA.push(line)), handlersB);
  return { a, b };
}

test("a request is answered with its handler's result", async () => {
  const { a } = pair({}, { onRequest: (method, params) => ({ method, doubled: params.n * 2 }) });
  assert.deepEqual(await a.request("double", { n: 21 }), { method: "double", doubled: 42 });
});

test("a handler that throws answers with an error carrying its code", async () => {
  const { a } = pair({}, {
    onRequest: () => {
      throw Object.assign(new Error("No such agent."), { code: "NOT_FOUND" });
    },
  });
  await assert.rejects(a.request("stop", {}), (error) => error.code === "NOT_FOUND" && error.message === "No such agent.");
});

test("a request to an end without handlers fails with UNKNOWN_METHOD", async () => {
  const { a } = pair();
  await assert.rejects(a.request("ping"), (error) => error.code === "UNKNOWN_METHOD");
});

test("notifications reach the other end", async () => {
  const seen = [];
  const { a } = pair({}, { onNotification: (method, params) => seen.push([method, params]) });
  a.notify("stream", { text: "hi" });
  await new Promise((resolve) => setTimeout(resolve, 5));
  assert.deepEqual(seen, [["stream", { text: "hi" }]]);
});

test("closing a peer fails its pending requests", async () => {
  const peer = createPeer(() => {});
  const waiting = peer.request("ping");
  peer.close(new Error("gone"));
  await assert.rejects(waiting, /gone/);
  await assert.rejects(peer.request("ping"), /gone/);
});
