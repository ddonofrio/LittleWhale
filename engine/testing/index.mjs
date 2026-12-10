// What an end-to-end test imports: `test` (node:test's, skipped when the suite runs only live tests), `covers`,
// `harness` and `liveHarness`, `liveTest`, and the scripted model's steps and readers. This file only gathers
// exports; see README.md.
import { test as nodeTest } from "node:test";
import { e2eMode } from "./live.mjs";

export { covers } from "./covers.mjs";
export { buildDefinition, harness, liveHarness, SCRIPTED } from "./harness.mjs";
export { e2eMode, LIVE_MODELS, liveKey, liveTest } from "./live.mjs";
export { call, callRaw, calls, disconnect, empty, fail, hang, overflow, rateLimit, raw, say, serverError } from "./scripted-model/index.mjs";
export { lastUserText, systemText, toolNames, toolResults } from "./scripted-model/index.mjs";

/**
 * A scripted end-to-end test: node:test's `test`, skipped when `LITTLEWHALE_E2E=live` runs only live tests.
 * @param {string} name
 * @param {object | Function} [options]
 * @param {Function} [fn]
 */
export function test(name, options, fn) {
  if (typeof options === "function") [options, fn] = [{}, options];
  const skip = e2eMode() === "live" ? "LITTLEWHALE_E2E=live runs only live tests" : options?.skip;
  return nodeTest(name, { ...options, skip }, fn);
}
