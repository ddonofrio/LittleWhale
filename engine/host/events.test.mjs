import assert from "node:assert/strict";
import { test } from "node:test";
import { createEventHub } from "./events.mjs";

test("an event reaches the listeners of its type and of every type, with its time", () => {
  const hub = createEventHub();
  const seen = [];
  hub.on("status", (event) => seen.push(["status", event.status]));
  hub.on("*", (event) => seen.push(["*", event.type]));
  const event = hub.emit("status", { status: "working" });
  assert.equal(typeof event.at, "number");
  assert.deepEqual(seen, [["status", "working"], ["*", "status"]]);
});

test("a listener stops when its returned function is called", () => {
  const hub = createEventHub();
  let count = 0;
  const off = hub.on("x", () => count++);
  hub.emit("x");
  off();
  hub.emit("x");
  assert.equal(count, 1);
});

test("an iterator sees the events from when it was opened, and ends when the hub ends", async () => {
  const hub = createEventHub();
  hub.emit("before");
  const iterator = hub.events();
  hub.emit("one");
  hub.emit("two");
  hub.end();
  const types = [];
  for await (const event of iterator) types.push(event.type);
  assert.deepEqual(types, ["one", "two"]);
});
