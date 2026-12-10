import assert from "node:assert/strict";
import { test } from "node:test";
import { boundDefinitions } from "../../runtime/surface.mjs";
import { directCallText, programTools, PTC_LIMITS, PTC_ONLY_INSTRUCTION, RUN_CODE_DESCRIPTIONS, runCodeDescription } from "./executor.mjs";

test("the texts are DeepSeek Harness's: the PTC-only section, the refusal of a direct call, and run_code's descriptions", () => {
  assert.equal(PTC_ONLY_INSTRUCTION, "`run_code` is the only tool you can call directly — a tool call naming any other tool fails. Reach every tool the SDK declares below from inside the program.");
  assert.equal(directCallText("read"), "only `run_code` is callable directly — call `read` from inside a `run_code` program instead");
  assert.equal(runCodeDescription("function-body"), RUN_CODE_DESCRIPTIONS["function-body"]);
  assert.equal(runCodeDescription("statements"), RUN_CODE_DESCRIPTIONS.statements);
  assert.equal(runCodeDescription(undefined), RUN_CODE_DESCRIPTIONS.statements);
  assert.match(RUN_CODE_DESCRIPTIONS["function-body"], /the BODY of an async function/);
});

test("the nested-call limits are DeepSeek Harness's defaults", () => {
  assert.deepEqual(PTC_LIMITS, { maxSubCallsPerMinute: 1024, maxParallelSubCalls: 10 });
});

test("a program tool is built once for each distinct binding", () => {
  let built = 0;
  const toolFor = programTools((definitions) => ({ serial: ++built, names: definitions.map((definition) => definition.name) }));
  const registered = [{ name: "read" }, { name: "grep" }, { name: "glob" }];
  const surface = { read: { from: "read" }, grep: { from: "grep" } };
  const first = toolFor(boundDefinitions(surface, registered));
  assert.deepEqual(first, { serial: 1, names: ["read", "grep"] });
  assert.equal(toolFor(boundDefinitions(surface, registered)), first);
  assert.equal(toolFor(boundDefinitions({ read: { from: "read" } }, registered)).serial, 2);
  assert.equal(toolFor(boundDefinitions(surface, registered)), first);
});
