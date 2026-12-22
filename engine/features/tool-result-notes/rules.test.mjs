import assert from "node:assert/strict";
import { test } from "node:test";
import { toolDeclarations } from "../../definition/arguments.mjs";
import { families } from "../../tools/index.mjs";
import { problemsOfFeature } from "../../definition/options.mjs";
import feature, { PLUGIN } from "./feature.mjs";
import { countResult, identicalResultNote, isStarved, isWindowNotice, MIN_USEFUL_RESULT_TOKENS, noRoomNote, onlyReads, resultKey, roomFor } from "./rules.mjs";

test("the notes are Unsloth Studio's texts", () => {
  assert.equal(identicalResultNote("read", 3), "\n\n[read returned exactly this 3 times; it will not change. Continue from what you have, in parts if needed, and finish the task.]");
  assert.equal(noRoomNote("read"), "\n\n[No room in the window for this result, so read returned nothing usable. Re-reading will not help. Continue from what you have, and deliver the work in parts if it will not fit at once.]");
});

test("the third identical result in a row is noted, then the count starts over", () => {
  const state = { lastKey: null, runs: 0 };
  const key = resultKey({ tool: "read", text: "same", args: { a: 1 }, starved: false });
  assert.deepEqual([1, 2, 3, 4, 5, 6].map(() => countResult(state, key, 3)), [null, null, 3, null, null, 3]);
});

test("a different result in between starts the count over; no limit never notes", () => {
  const state = { lastKey: null, runs: 0 };
  const same = resultKey({ tool: "read", text: "x", args: {}, starved: false });
  const other = resultKey({ tool: "read", text: "y", args: {}, starved: false });
  assert.deepEqual([same, same, other, same, same].map((key) => countResult(state, key, 3)), [null, null, null, null, null]);
  const unlimited = { lastKey: null, runs: 0 };
  for (let index = 0; index < 10; index += 1) assert.equal(countResult(unlimited, same, null), null);
});

test("the same result for other arguments is another result, unless it is the window's notice", () => {
  const a = (text, args) => resultKey({ tool: "read", text, args, starved: false });
  assert.notEqual(a("x", { p: 1 }), a("x", { p: 2 }));
  assert.equal(a("x", { p: 1, q: 2 }), a("x", { q: 2, p: 1 }));
  assert.equal(a("cut: 10 chars for the model; see file", { p: 1 }), a("cut: 10 chars for the model; see file", { p: 2 }));
  assert.equal(resultKey({ tool: "read", text: "", args: { p: 1 }, starved: true }), resultKey({ tool: "read", text: "", args: { p: 2 }, starved: true }));
  assert.equal(isWindowNotice("no context room left"), true);
});

test("a call only reads when its tool declares so for these arguments, through an alias too; one nobody declares acts", () => {
  const library = toolDeclarations(families);
  const declarations = { ...library, look: { as: { tool: "browser_screenshot", arguments: { path: "{file}" } } }, press: { as: { tool: "browser_press_key", arguments: { key: "w" } } } };
  const reads = (tool, args) => onlyReads(declarations, tool, args);
  for (const tool of ["read", "grep", "web_fetch", "browser_snapshot", "browser_screenshot", "look"]) assert.equal(reads(tool, {}), true, tool);
  for (const tool of ["browser_hold_key", "browser_press_key", "browser_click", "browser_evaluate", "press", "bash", "write", "computer", "subagent", "mcp__maps__move"]) assert.equal(reads(tool, {}), false, tool);
  assert.equal(reads("browser_screenshot", { path: "a.png" }), false, "a picture kept in a file is written");
  assert.equal(reads("look", { file: "a.png" }), false);
  assert.equal(reads("read", undefined), true);
});

test("a result had no room when under 64 tokens were left and it is empty or the window's notice", () => {
  assert.equal(MIN_USEFUL_RESULT_TOKENS, 64);
  assert.equal(roomFor({ contextWindow: 1000, inputTokens: 900, outputTokens: 50 }), 50);
  assert.equal(roomFor({ contextWindow: null, inputTokens: 900 }), null);
  assert.equal(isStarved({ room: 50, text: "" }), true);
  assert.equal(isStarved({ room: 50, text: "no context room left" }), true);
  assert.equal(isStarved({ room: 50, text: "OK" }), false);
  assert.equal(isStarved({ room: 64, text: "" }), false);
  assert.equal(isStarved({ room: null, text: "" }), false);
});

test("the feature is sound, follows Unsloth in its preset, and mounts nothing when both notes are off", () => {
  assert.deepEqual(problemsOfFeature(feature), []);
  assert.deepEqual(feature.options.map((option) => option.presets.unsloth), [3, true]);
  assert.deepEqual(feature.options.map((option) => option.presets.deepseek), [null, false]);
  const definition = { agents: [{ id: "lead", models: [] }], options: { nudges: { noticePlacement: "user-message" } } };
  assert.deepEqual(feature.compile({ definition, options: { identicalResultLimit: null, noRoomNote: false }, routes: {} }), {});
  const [row] = feature.compile({ definition, options: { identicalResultLimit: 3, noRoomNote: true }, routes: {}, declarations: (agent) => ({ read: { readOnly: true, of: agent.id } }) }).root;
  assert.equal(row.name, PLUGIN);
  assert.deepEqual(row.config, { identicalResultLimit: 3, noRoomNote: true, placement: "user-message", models: { "lw-lead": [] }, declarations: { "lw-lead": { read: { readOnly: true, of: "lead" } } } });
});
