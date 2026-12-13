import assert from "node:assert/strict";
import { test } from "node:test";
import { forkBoundary } from "./fork.mjs";

/** A log of these event types, each with its sequence number. */
const log = (...types) => types.map((type, seq) => (typeof type === "string" ? { type, seq } : { ...type, seq }));

test("a log with no ended turn has no boundary to fork at", () => {
  assert.equal(forkBoundary(log("session/created", "turn/start", "user/message")), undefined);
  assert.equal(forkBoundary([]), undefined);
});

test("the boundary is the last ended turn, with the events after it that belong to no turn", () => {
  assert.equal(forkBoundary(log("session/created", "turn/start", "turn/end")), 2);
  assert.equal(forkBoundary(log("turn/start", "turn/end", "plugin:littlewhale/x", "session/title")), 3);
});

test("a turn started after the last ended one is left out", () => {
  assert.equal(forkBoundary(log("turn/start", "turn/end", "x", "turn/start", "step/start")), 2);
});

test("a message appended for the next turn, or an inbox splice, ends the boundary before it", () => {
  assert.equal(forkBoundary(log("turn/start", "turn/end", { type: "user/message", surfaceOp: "append" }, "turn/start")), 1);
  assert.equal(forkBoundary(log("turn/start", "turn/end", "agent/inbox/spliced")), 1);
  // A user message that is not appended to the surface, such as one inside a turn's repair, does not end it.
  assert.equal(forkBoundary(log("turn/start", "turn/end", { type: "user/message", surfaceOp: "none" })), 2);
});
