import assert from "node:assert/strict";
import { test } from "node:test";
import { capIsRoom, capOf, estimatedRoom, MIN_REPLY_TOKENS } from "./rule.mjs";

test("the option caps the reply when it is below the model's limit and the room", () => {
  assert.equal(capOf({ option: 8192, modelLimit: 32000, room: 20000 }), 8192);
  assert.equal(capOf({ option: 8192, modelLimit: null, room: null }), 8192);
});

test("a model limit below the option caps the reply at the model's limit", () => {
  assert.equal(capOf({ option: 8192, modelLimit: 4096, room: 20000 }), 4096);
});

test("with no limit chosen, a model of a catalog keeps the limit its maker publishes, within the room", () => {
  assert.equal(capOf({ option: null, modelLimit: 4096, catalog: true, room: 20000 }), 4096);
  assert.equal(capOf({ option: null, modelLimit: 4096, catalog: true, room: 1500 }), 1500);
});

test("with no limit chosen, a server no catalog describes is given none, whatever its listing says", () => {
  assert.equal(capOf({ option: null, modelLimit: 4096, catalog: false, room: 1500 }), null);
});

test("a prompt that leaves less room than the cap caps the reply at the room, never below the minimum", () => {
  assert.equal(capOf({ option: 8192, modelLimit: 32000, room: 1500 }), 1500);
  assert.equal(capOf({ option: 8192, modelLimit: 32000, room: 0 }), MIN_REPLY_TOKENS);
  assert.equal(capOf({ option: 8192.5, modelLimit: null, room: 9000.7 }), 8192);
});

test("a cap is the window's room when the room is lower than every limit of the reply's own", () => {
  assert.equal(capIsRoom({ option: 8192, modelLimit: 32000, room: 1500 }), true);
  assert.equal(capIsRoom({ option: 8192, modelLimit: 32000, room: 8192 }), false);
  assert.equal(capIsRoom({ option: 8192, modelLimit: 32000, room: null }), false);
  assert.equal(capIsRoom({ option: null, modelLimit: 4096, catalog: false, room: 1500 }), false);
});

test("with neither the option nor the model's limit, the reply has none: the room alone is no limit", () => {
  assert.equal(capOf({ option: null, modelLimit: null, catalog: true, room: 1000 }), null);
});

test("the room is the window less the prompt at four characters a token, unknown without a window", () => {
  const messages = [{ role: "user", content: [{ type: "text", text: "x".repeat(4000) }] }];
  const room = estimatedRoom({ window: 8192, messages });
  assert.ok(room < 8192 - 1000 && room > 8192 - 1100, String(room));
  assert.equal(estimatedRoom({ window: 100, messages }), 0);
  assert.equal(estimatedRoom({ window: null, messages }), null);
});
