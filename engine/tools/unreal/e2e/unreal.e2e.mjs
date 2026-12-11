// The unreal family through the public API, on the scripted model and a stand-in for Epic's Unreal MCP server
// (unreal-server.mjs): an agent given the Unreal toolsets reaches them through mcp__unreal__call_tool with Studio's
// guide in its system prompt; a dotted tool name is split; a parameter Epic asks a default for is filled and sent
// once more; a required one and the toolsets' own errors reach the model; an unknown name gets the real ones; the call
// asks first under the mcp feature's approval; and an agent without an Unreal server gets a note.
import assert from "node:assert/strict";
import { call, covers, harness, say, systemText, test, toolResults } from "../../../testing/index.mjs";
import { CALL_GUIDE } from "../rules.mjs";
import { startUnrealServer } from "./unreal-server.mjs";

/** The features these harnesses mount: the mcp feature starts the server. */
const FEATURES = ["mcp"];
const GAME = "unsloth_game_tools.GameTemplateTools";
const LEVEL = "unsloth_level_tools.LevelSaveTools";
const CALL = "mcp__unreal__call_tool";

/** A stand-in Unreal server for one test, closed when it ends. */
async function unreal(t) {
  const server = await startUnrealServer();
  t.after(() => server.close());
  return server;
}

/** A harness whose lead is given the stand-in and the toolsets named, with MCP calls that do not ask. */
function withUnreal(t, server, tools, script, spec = {}) {
  return harness(t, {
    features: FEATURES,
    mcpServers: [{ name: "unreal", title: "Unreal Editor", transport: "http", url: server.url }],
    agents: [{ mcpServers: ["unreal"], tools }],
    options: { mcp: { mcpToolLoading: "eager", mcpApproval: "never", ...spec.mcp } },
    script,
    ...spec,
  });
}

/** The text of the tool result the model read in its request `index`. */
const resultIn = (h, index) => toolResults(h.requests()[index]).at(-1);

test("a level is saved through call_tool, with Studio's guide in the system prompt", async (t) => {
  covers(t, "tool.unsloth_level_tools.LevelSaveTools:valid");
  const server = await unreal(t);
  const h = await withUnreal(t, server, [LEVEL], [
    call(CALL, { toolset_name: LEVEL, tool_name: "save_current_level_as", arguments: { level_path: "/Game/Maps/Harbor" } }),
    say("Saved."),
  ]);
  await h.send("Save the level as Harbor.");
  assert.equal(resultIn(h, 1).text, "/Game/Maps/Harbor");
  assert.equal(server.editor.level, "/Game/Maps/Harbor");
  assert.ok(systemText(h.requests()[0]).includes(`Unreal Editor: run its toolsets with ${CALL}.\n${CALL_GUIDE}`));
});

test("a game template is added through call_tool", async (t) => {
  covers(t, "tool.unsloth_game_tools.GameTemplateTools:valid");
  const server = await unreal(t);
  const h = await withUnreal(t, server, [GAME], [call(CALL, { toolset_name: GAME, tool_name: "add_game_template", arguments: { template: "vehicleadv" } }), say("Added.")]);
  await h.send("Start a car game.");
  assert.equal(JSON.parse(resultIn(h, 1).text).game_mode, "/Game/VehicleTemplate/Blueprints/BP_VehicleAdvGameMode.BP_VehicleAdvGameMode_C");
  assert.ok(systemText(h.requests()[0]).includes(CALL_GUIDE));
});

test("a tool name given as toolset.tool without a toolset is split before the call", async (t) => {
  covers(t, "tool.unsloth_game_tools.GameTemplateTools:dotted-name");
  const server = await unreal(t);
  const h = await withUnreal(t, server, [GAME], [call(CALL, { tool_name: `${GAME}.place_player_start`, arguments: { x: 0, y: 100, yaw: 90 } }), say("Placed.")]);
  await h.send("Place the player start.");
  assert.deepEqual(server.calls, [{ toolset_name: GAME, tool_name: "place_player_start", arguments: { x: 0, y: 100, yaw: 90 } }]);
  assert.equal(JSON.parse(resultIn(h, 1).text).replaced, 1);
  assert.equal(resultIn(h, 1).error ?? false, false);
});

test("a parameter Epic asks a default for is filled from the toolset's schema and the call is sent once more", async (t) => {
  covers(t, "tool.unsloth_game_tools.GameTemplateTools:defaults");
  const server = await unreal(t);
  const h = await withUnreal(t, server, [GAME], [call(CALL, { toolset_name: "EditorTools", tool_name: "spawn_actor", arguments: { actor_class: "Cube" } }), say("Spawned.")]);
  await h.send("Spawn a cube.");
  assert.deepEqual(server.calls.map((item) => item.arguments), [{ actor_class: "Cube" }, { actor_class: "Cube", rotation: null, label: "Actor" }]);
  assert.deepEqual(JSON.parse(resultIn(h, 1).text), { spawned: "Cube", rotation: null, label: "Actor" });
});

test("a required parameter left out reaches the model as Epic's error and is not sent again", async (t) => {
  covers(t, "tool.unsloth_level_tools.LevelSaveTools:invalid-arguments");
  const server = await unreal(t);
  const h = await withUnreal(t, server, [LEVEL], [call(CALL, { toolset_name: LEVEL, tool_name: "save_current_level_as", arguments: {} }), say("I need a path.")]);
  await h.send("Save the level.");
  assert.equal(server.calls.length, 1);
  assert.equal(resultIn(h, 1).text, 'Error: input param "level_path" is required by the function input schema Json, but is missing');
});

test("a toolset that does not exist gets the server's toolsets in its error", async (t) => {
  covers(t, "tool.unsloth_level_tools.LevelSaveTools:unknown-name");
  const server = await unreal(t);
  const h = await withUnreal(t, server, [LEVEL], [call(CALL, { toolset_name: "LevelSaveTools", tool_name: "save_current_level", arguments: {} }), say("Wrong toolset.")]);
  await h.send("Save the level.");
  assert.equal(resultIn(h, 1).text, `Error: Toolset 'LevelSaveTools' not found\nToolsets on this server: ${LEVEL}, ${GAME}, EditorTools`);
});

test("a tool that does not exist gets its toolset's tools in its error", async (t) => {
  covers(t, "tool.unsloth_level_tools.LevelSaveTools:unknown-name");
  const server = await unreal(t);
  const h = await withUnreal(t, server, [LEVEL], [call(CALL, { toolset_name: LEVEL, tool_name: "save", arguments: {} }), say("Wrong tool.")]);
  await h.send("Save the level.");
  assert.equal(resultIn(h, 1).text, `Error: Unknown tool save\nTools in ${LEVEL}: get_current_level_path, save_current_level, save_current_level_as`);
});

test("saving a level that was never saved reads the toolset's own error", async (t) => {
  covers(t, "tool.unsloth_level_tools.LevelSaveTools:failure");
  const server = await unreal(t);
  const h = await withUnreal(t, server, [LEVEL], [call(CALL, { toolset_name: LEVEL, tool_name: "save_current_level", arguments: {} }), say("Never saved.")]);
  await h.send("Save the level.");
  assert.equal(resultIn(h, 1).text, "Error: This level has never been saved; call save_current_level_as first");
  assert.equal(server.calls.length, 1);
});

test("an unknown game template reads the toolset's own error", async (t) => {
  covers(t, "tool.unsloth_game_tools.GameTemplateTools:failure");
  const server = await unreal(t);
  const h = await withUnreal(t, server, [GAME], [call(CALL, { toolset_name: GAME, tool_name: "add_game_template", arguments: { template: "racing" } }), say("No such template.")]);
  await h.send("Start a racing game.");
  assert.equal(resultIn(h, 1).text, "Error: Unknown template 'racing'; one of ['thirdperson', 'vehicleadv']");
});

test("under risky-verbs call_tool asks first, and a rejected call does not reach the editor", async (t) => {
  covers(t, "tool.unsloth_level_tools.LevelSaveTools:boundary");
  const server = await unreal(t);
  const h = await withUnreal(t, server, [LEVEL], [call(CALL, { toolset_name: LEVEL, tool_name: "save_current_level", arguments: {} }), say("Not allowed.")], {
    mcp: { mcpApproval: "risky-verbs" },
    client: { approvals: true },
    answer: (request) => (request.kind === "approval" ? { choice: "reject" } : undefined),
  });
  await h.send("Save the level.");
  assert.deepEqual(h.eventsOf("interaction").map((event) => event.tool), [CALL]);
  assert.deepEqual(server.calls, []);
  assert.equal(h.lastToolResult().error, true);
});

for (const [tool, other] of [[GAME, "Game"], [LEVEL, "Level"]]) {
  test(`without an Unreal MCP server the ${other.toLowerCase()} toolset is not offered, and a note says so`, async (t) => {
    if (tool === GAME) covers(t, "tool.unsloth_game_tools.GameTemplateTools:unavailable");
    else covers(t, "tool.unsloth_level_tools.LevelSaveTools:unavailable");
    const h = await harness(t, { features: FEATURES, agents: [{ tools: [tool] }], script: [say("No Unreal.")] });
    await h.send("Save the level.");
    const note = `The tool ${tool} is not offered to Lead: it runs inside Unreal Editor and is reached through its MCP server, and Lead is given no MCP server named unreal that this harness starts.`;
    assert.deepEqual(h.node.notes, [note]);
    assert.ok(!systemText(h.requests()[0]).includes(CALL_GUIDE));
  });
}
