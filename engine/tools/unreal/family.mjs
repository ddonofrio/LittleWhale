// The unreal family: Unsloth Studio's two Unreal Editor toolsets, `unsloth_game_tools.GameTemplateTools` and
// `unsloth_level_tools.LevelSaveTools`. They are Python that runs inside Unreal Editor (python/, copied unchanged and
// put into a project by install.mjs), registered with Epic's toolset registry and reached through Epic's Unreal MCP
// server's `call_tool`, which the mcp feature offers as `mcp__<server>__call_tool`. So the family puts no tool on the
// surface: giving an agent either toolset mounts plugin.mjs in its preset, which runs Studio's call_tool adapter
// (adapter.mjs) around the agent's Unreal calls and puts Studio's guide in its system prompt. An agent given no Unreal
// MCP server (rules.mjs, `UNREAL_SERVER_NAME`) gets a note instead.
import { noServerNote, unrealServersOf } from "./rules.mjs";

/** The family's plugin's file URL, as the patch names it. */
export const PLUGIN = new URL("./plugin.mjs", import.meta.url).href;

/**
 * The classes both toolsets share. `unavailable`: no Unreal server, a note; `failure`: the toolset's own error, as a
 * sentence; `boundary`: call_tool asks first under the mcp feature's approval; `invalid-arguments`: a required
 * parameter left out reaches the model as Epic's error, not sent again; `dotted-name`: a `<toolset>.<tool>` name is
 * split before the call; `unknown-name`: a toolset or tool that does not exist gets the real names; `live`: a live model
 * calls it on the stand-in server; `editor`: inside a real Unreal Editor, by hand. `limits`: none of their own (the mcp
 * feature's time-out applies).
 */
const shared = [
  { id: "valid", on: "scripted" },
  { id: "unavailable", on: "scripted" },
  { id: "failure", on: "scripted" },
  { id: "live", on: "live" },
  { id: "editor", on: "manual" },
];

export default {
  id: "unreal",
  title: "Unreal Editor",
  tools: [
    {
      id: "unsloth_game_tools.GameTemplateTools", when: "it is given an MCP server named unreal that the harness starts, whose call_tool then runs the toolset's tools",
      // `defaults`: a parameter Epic asks a default for that the schema lets be left out is filled and sent once more.
      classes: [...shared, { id: "dotted-name", on: "scripted" }, { id: "defaults", on: "scripted" }],
    },
    {
      id: "unsloth_level_tools.LevelSaveTools", when: "it is given an MCP server named unreal that the harness starts, whose call_tool then runs the toolset's tools",
      classes: [...shared, { id: "invalid-arguments", on: "scripted" }, { id: "unknown-name", on: "scripted" }, { id: "boundary", on: "scripted" }],
    },
  ],
  /**
   * The plugin in the preset of an agent given an Unreal MCP server, or a note for each toolset when it has none.
   * @param {{ definition: import("../../definition/types.mjs").Definition, agent: import("../../definition/types.mjs").Agent, tools: string[], options: Record<string, any> }} input
   */
  compile({ definition, agent, tools, options }) {
    const servers = unrealServersOf(definition, agent, options?.mcp ?? { mcpStdio: true });
    if (!servers.length) return { notes: tools.map((id) => noServerNote(id, agent.name)) };
    return { preset: [{ id: "littlewhale-unreal", name: PLUGIN, config: { servers, toolsets: [...tools] } }] };
  },
};
