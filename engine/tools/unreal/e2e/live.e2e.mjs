// The unreal family on a live small model, against the stand-in for Epic's Unreal MCP server (unreal-server.mjs):
// asked in plain words, the model reaches each toolset through mcp__unreal__call_tool unaided, guided by Studio's
// guide. Runs with LITTLEWHALE_E2E=live or all, and is skipped without an OpenRouter key.
import assert from "node:assert/strict";
import { covers, liveHarness, liveTest } from "../../../testing/index.mjs";
import { startUnrealServer } from "./unreal-server.mjs";

const FEATURES = ["mcp"];
const GAME = "unsloth_game_tools.GameTemplateTools";
const LEVEL = "unsloth_level_tools.LevelSaveTools";
const PROMPT = "You build games in the user's Unreal Editor with the tools of its MCP server.";

/** A live harness whose lead is given the stand-in and one toolset. */
async function withUnreal(t, live, tool) {
  const server = await startUnrealServer();
  t.after(() => server.close());
  const h = await liveHarness(
    t,
    {
      features: FEATURES,
      mcpServers: [{ name: "unreal", title: "Unreal Editor", transport: "http", url: server.url }],
      agents: [{ mcpServers: ["unreal"], tools: [tool], prompt: PROMPT }],
      options: { mcp: { mcpToolLoading: "eager", mcpApproval: "never" } },
    },
    live,
  );
  return { h, server };
}

liveTest("a live small model saves the open Unreal level through call_tool", async (t, live) => {
  covers(t, "tool.unsloth_level_tools.LevelSaveTools:live");
  const { h, server } = await withUnreal(t, live, LEVEL);
  const answer = await h.send("The open level in Unreal has never been saved. Save it as /Game/Maps/Harbor.");
  assert.equal(answer.error, false, answer.text);
  assert.equal(server.editor.level, "/Game/Maps/Harbor", JSON.stringify(server.calls));
});

liveTest("a live small model adds Epic's vehicle template through call_tool", async (t, live) => {
  covers(t, "tool.unsloth_game_tools.GameTemplateTools:live");
  const { h, server } = await withUnreal(t, live, GAME);
  const answer = await h.send("Add Epic's vehicle game template (vehicleadv) to my Unreal project.");
  assert.equal(answer.error, false, answer.text);
  assert.ok(server.calls.some((item) => item.toolset_name === GAME && item.tool_name === "add_game_template"), JSON.stringify(server.calls));
});
