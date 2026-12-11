import assert from "node:assert/strict";
import { test } from "node:test";
import { problemsOfFeature } from "../../definition/options.mjs";
import feature, { PLUGIN } from "./feature.mjs";
import { breakerText, isInvalidArguments, nextRun, trips } from "./rule.mjs";

const invalid = { isError: true, error: { info: { code: "INVALID_ARGS" } } };

test("the feature is a sound declaration; compile mounts the plugin only with a limit", () => {
  assert.deepEqual(problemsOfFeature(feature), []);
  const definition = { providers: [], agents: [] };
  const on = feature.compile({ definition, options: { malformedCallLimit: 3 }, optionsFor: () => ({}), routes: {} });
  assert.equal(on.root[0].name, PLUGIN);
  assert.equal(on.root[0].config.malformedCallLimit, 3);
  assert.deepEqual(feature.compile({ definition, options: { malformedCallLimit: null }, optionsFor: () => ({}), routes: {} }), {});
});

test("only an error result with the invalid-arguments code counts", () => {
  assert.equal(isInvalidArguments(invalid), true);
  assert.equal(isInvalidArguments({ isError: true, error: { info: { code: "UNKNOWN_TOOL" } } }), false);
  assert.equal(isInvalidArguments({ isError: false }), false);
  assert.equal(isInvalidArguments(undefined), false);
});

test("a run grows on invalid arguments and starts over on anything else", () => {
  let run = { count: 0, tool: null };
  run = nextRun(run, { tool: "read", result: invalid });
  run = nextRun(run, { tool: "read", result: invalid });
  assert.deepEqual(run, { count: 2, tool: "read" });
  assert.deepEqual(nextRun(run, { tool: "read", result: { isError: false } }), { count: 0, tool: null });
});

test("a run trips at the limit, and never without one", () => {
  assert.equal(trips(2, 3), false);
  assert.equal(trips(3, 3), true);
  assert.equal(trips(99, null), false);
});

test("the breaker's error is Kilo Code's, with the limit", () => {
  assert.equal(breakerText("read", 3), 'Stopped after 3 consecutive invalid-argument failures for the "read" tool. The model kept re-issuing malformed input, so the turn was aborted to avoid burning tokens.');
});
