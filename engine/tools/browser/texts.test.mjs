import assert from "node:assert/strict";
import { test } from "node:test";
import { KEYS } from "./request.mjs";
import { FILE_SCRIPTS_NOTE, libraryFiles, libraryTool, parameterSchema, TOOL_IDS, toolText } from "./texts.mjs";

test("every browser tool's description and parameters come from its library file", () => {
  for (const id of TOOL_IDS) {
    const { description, parameters } = libraryTool(id);
    assert.ok(description.length > 20, id);
    assert.ok(!description.includes("## Parameters"), id);
    for (const parameter of Object.values(parameters)) assert.ok(["string", "number", "integer", "boolean"].includes(parameter.type), id);
  }
  assert.deepEqual(libraryFiles("browser_click"), { file: "tools/vendor/unsloth-studio/web/browser-click.json", prompt: "vendor/unsloth-studio/tools/browser-click.md" });
  assert.match(libraryTool("browser_navigate").description, /^Open a web page/);
});

test("the tools whose texts are LittleWhale's are in its own part of the library, and speak of no browser panel", () => {
  for (const id of ["browser_navigate", "browser_scroll", "browser_press_key", "browser_hold_key", "browser_screenshot", "browser_history", "browser_tabs"]) {
    assert.equal(libraryFiles(id).file, `tools/littlewhale/web/${id.replace(/_/g, "-")}.json`);
    assert.doesNotMatch(libraryTool(id).description, /panel|chat|browser_read_file|browser_edit_file/, id);
  }
});

test("the two key tools name their keys in the same words, and only the one that holds takes a time", () => {
  const [press, hold] = ["browser_press_key", "browser_hold_key"].map(libraryTool);
  assert.deepEqual(press.parameters.key, hold.parameters.key);
  for (const key of [...KEYS, "F1 to F12"]) assert.ok(press.parameters.key.description.includes(key), key);
  assert.deepEqual([Object.keys(press.parameters), Object.keys(hold.parameters)], [["key"], ["key", "seconds"]]);
  assert.equal(hold.parameters.seconds.required, true);
});

test("a parameter whose type lists its values becomes a string with an enum", () => {
  assert.deepEqual(parameterSchema({ name: "key", type: '"Enter" | "Escape"', required: true, description: "" }), { type: "string", enum: ["Enter", "Escape"], required: true, description: "" });
  assert.deepEqual(parameterSchema({ name: "x", type: "number", required: false, description: "d" }), { type: "number", description: "d" });
  assert.deepEqual(libraryTool("browser_scroll").parameters.direction.enum, ["down", "up"]);
});

test("browser_evaluate's description says a script in a file's page runs without asking only where browserFileScripts allows it", () => {
  assert.equal(FILE_SCRIPTS_NOTE, "In a page opened from a file of the workspace, the script runs without asking the user.");
  assert.equal(toolText("browser_evaluate", { fileScripts: "allow" }).description, `${libraryTool("browser_evaluate").description} ${FILE_SCRIPTS_NOTE}`);
  assert.deepEqual(toolText("browser_evaluate", { fileScripts: "block" }), libraryTool("browser_evaluate"));
  assert.deepEqual(toolText("browser_snapshot", { fileScripts: "allow" }), libraryTool("browser_snapshot"));
});
