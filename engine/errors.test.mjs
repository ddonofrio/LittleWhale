import assert from "node:assert/strict";
import { test } from "node:test";
import { asEngineError, EngineError } from "./errors.mjs";

test("an error with a code becomes an EngineError with that code and message", () => {
  const cause = Object.assign(new Error("No live agent has the session \"x\"."), { code: "UNKNOWN_SESSION" });
  const error = asEngineError(cause);
  assert.ok(error instanceof EngineError);
  assert.equal(error.code, "UNKNOWN_SESSION");
  assert.equal(error.message, cause.message);
  assert.equal(error.cause, cause);
});

test("an error without a code becomes FAILED, and an EngineError is kept as it is", () => {
  assert.equal(asEngineError(new Error("boom")).code, "FAILED");
  const engine = new EngineError("NODE_CLOSED", "closed");
  assert.equal(asEngineError(engine), engine);
});
