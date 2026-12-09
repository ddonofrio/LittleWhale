// The tools a swarm asks of its agents exist in the tool library, each with the description the model sees.
import assert from "node:assert/strict";
import { test } from "node:test";
import { TOOLS } from "../public/swarm.js";
import { listTools, readTool } from "../tool-library.mjs";

test("every swarm tool is in the tool library with its description", async () => {
  for (const [key, path] of Object.entries(TOOLS)) {
    const tool = await readTool(path);
    assert.ok(tool, `${key}: ${path} is not in the tool library`);
    assert.ok(tool.prompt?.text, `${key}: ${path} has no description`);
  }
});

test("LittleWhale's own tools show under its name", async () => {
  const top = await listTools("");
  assert.ok(top.entries.some((entry) => entry.type === "folder" && entry.path === "littlewhale" && entry.label === "LittleWhale"));
});
