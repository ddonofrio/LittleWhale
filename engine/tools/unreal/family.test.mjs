import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import family, { PLUGIN } from "./family.mjs";
import { CALL_GUIDE, callToolOf, guideText, noServerNote, unrealServersOf, UNREAL_SERVER_NAME } from "./rules.mjs";

const GAME = "unsloth_game_tools.GameTemplateTools";
const LEVEL = "unsloth_level_tools.LevelSaveTools";

const definition = {
  mcpServers: [
    { name: "unreal", transport: "http", url: "http://127.0.0.1:1/mcp", enabled: true },
    { name: "unreal-local", transport: "stdio", command: "x", args: [], enabled: true },
    { name: "store", transport: "http", url: "http://127.0.0.1:2/mcp", enabled: true },
    { name: "unreal_off", transport: "http", url: "http://127.0.0.1:3/mcp", enabled: false },
  ],
};

test("an Unreal server is one named unreal, or unreal- or unreal_ and more", () => {
  for (const name of ["unreal", "Unreal", "unreal-2", "unreal_game"]) assert.ok(UNREAL_SERVER_NAME.test(name), name);
  for (const name of ["unrealistic", "my-unreal", "store"]) assert.ok(!UNREAL_SERVER_NAME.test(name), name);
});

test("an agent's Unreal servers are those it is given that the node starts", () => {
  const agent = { mcpServers: ["unreal", "unreal-local", "store", "unreal_off"] };
  assert.deepEqual(unrealServersOf(definition, agent, { mcpStdio: true }), ["unreal", "unreal-local"]);
  assert.deepEqual(unrealServersOf(definition, agent, { mcpStdio: false }), ["unreal"]);
  assert.deepEqual(unrealServersOf(definition, { mcpServers: ["store"] }, { mcpStdio: true }), []);
});

test("compile mounts the plugin with the agent's Unreal servers and puts nothing on the surface", () => {
  const out = family.compile({ definition, agent: { name: "Lead", mcpServers: ["unreal", "store"] }, tools: [GAME, LEVEL], options: { mcp: { mcpStdio: true } } });
  assert.deepEqual(out, { preset: [{ id: "littlewhale-unreal", name: PLUGIN, config: { servers: ["unreal"], toolsets: [GAME, LEVEL] } }] });
});

test("compile gives a note for each toolset when the agent has no Unreal server", () => {
  const out = family.compile({ definition, agent: { name: "Lead", mcpServers: ["store"] }, tools: [LEVEL], options: {} });
  assert.deepEqual(out, { notes: [noServerNote(LEVEL, "Lead")] });
  assert.equal(out.notes[0], "The tool unsloth_level_tools.LevelSaveTools is not offered to Lead: it runs inside Unreal Editor and is reached through its MCP server, and Lead is given no MCP server named unreal that this harness starts.");
});

test("the guide is Studio's, as the prompt library keeps it", () => {
  const library = readFileSync(new URL("../../../prompts/vendor/unsloth-studio/tools/unreal-call-tool-guide.md", import.meta.url), "utf8");
  assert.equal(library.split(/^---$/m)[2].trim(), CALL_GUIDE);
});

test("the guide's section names the agent's call_tool, and is empty without one", () => {
  assert.equal(callToolOf("unreal"), "mcp__unreal__call_tool");
  assert.equal(guideText(["mcp__unreal__call_tool"]), `Unreal Editor: run its toolsets with mcp__unreal__call_tool.\n${CALL_GUIDE}`);
  assert.equal(guideText([]), "");
});

test("each toolset declares its classes, the editor's by hand", () => {
  for (const tool of family.tools) {
    const ids = tool.classes.map((item) => item.id);
    for (const id of ["valid", "unavailable", "failure", "live", "editor"]) assert.ok(ids.includes(id), `${tool.id} ${id}`);
    assert.equal(tool.classes.find((item) => item.id === "editor").on, "manual");
  }
});
