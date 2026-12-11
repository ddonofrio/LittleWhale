import assert from "node:assert/strict";
import { test } from "node:test";
import { capOf, estimatedRoom, MIN_REPLY_TOKENS } from "./rule.mjs";

test("the option caps the reply when it is below the model's limit and the room", () => {
  assert.equal(capOf({ option: 8192, modelLimit: 32000, room: 20000 }), 8192);
  assert.equal(capOf({ option: 8192, modelLimit: null, room: null }), 8192);
});

test("a model limit below the option caps the reply at the model's limit", () => {
  assert.equal(capOf({ option: 8192, modelLimit: 4096, room: 20000 }), 4096);
});

test("the model limit chosen as the option caps the reply at the model's declared limit", () => {
  assert.equal(capOf({ option: null, modelLimit: 4096, room: 20000 }), 4096);
});

test("a prompt that leaves less room than the cap caps the reply at the room, never below the minimum", () => {
  assert.equal(capOf({ option: 8192, modelLimit: 32000, room: 1500 }), 1500);
  assert.equal(capOf({ option: 8192, modelLimit: 32000, room: 0 }), MIN_REPLY_TOKENS);
  assert.equal(capOf({ option: 8192.5, modelLimit: null, room: 9000.7 }), 8192);
});

test("with neither the option nor the model's limit, nothing replaces the adapter's limit", () => {
  assert.equal(capOf({ option: null, modelLimit: null, room: 1000 }), null);
});

test("the room is the window less the prompt at four characters a token, unknown without a window", () => {
  const messages = [{ role: "user", content: [{ type: "text", text: "x".repeat(4000) }] }];
  const room = estimatedRoom({ window: 8192, messages });
  assert.ok(room < 8192 - 1000 && room > 8192 - 1100, String(room));
  assert.equal(estimatedRoom({ window: 100, messages }), 0);
  assert.equal(estimatedRoom({ window: null, messages }), null);
});
