// The unreal family's rules, as plain functions: which of an agent's MCP servers is Unreal Editor's, the note an
// agent gets when it has none, the configuration of the family's plugin, and the texts the model reads about Unreal.
// It starts nothing and reads no file: family.mjs and plugin.mjs apply it.
import { prefixOf, serversOf } from "../../features/mcp/rules.mjs";
import { CALL_TOOL } from "./adapter.mjs";

/**
 * A server is Unreal Editor's when its name is `unreal`, or starts with `unreal-` or `unreal_` (any case), as
 * Unsloth Studio's built-in Unreal server is `unreal`.
 */
export const UNREAL_SERVER_NAME = /^unreal(?:$|[-_])/i;

/**
 * Studio's guide to the Unreal server's `call_tool`, verbatim (`CALL_GUIDE`, studio/backend/integrations/unreal/
 * __init__.py, commit 2453070, AGPL-3.0). Studio appends it to `call_tool`'s description; the engine puts it in the
 * system prompt of each agent given the Unreal toolsets, after `callLead` (see `guideText`).
 */
export const CALL_GUIDE = `Unreal tips: call tools by their short name with toolset_name (describe_toolset lists them); pass every parameter in
the schema, null for optional objects. For a playable game start from Epic's templates:
unsloth_game_tools.GameTemplateTools add_game_template, then set_level_game_mode and place_player_start; do not
build a player pawn, input or vehicle physics by hand. Save with unsloth_level_tools.LevelSaveTools
(save_current_level_as once, then save_current_level) before StartPIE: Play In Editor on a never-saved level can crash
the editor. After StartPIE, check get_play_state (and set_vehicle_input for a car) before calling the game playable.
In execute_tool_script define run(); only json, math, re, time, copy and datetime import (no random). Never delete
existing /Game folders unless the user asks.`;

/**
 * The line before the guide in the system prompt: which tool `call_tool` is, since the guide no longer sits in its
 * description.
 * @param {string[]} tools  the registered names of the agent's `call_tool`s
 * @returns {string}
 */
export const callLead = (tools) => `Unreal Editor: run its toolsets with ${tools.join(" or ")}.`;

/**
 * The guide section of the system prompt for the `call_tool`s an agent has now, or "" when it has none.
 * @param {string[]} tools
 * @returns {string}
 */
export function guideText(tools) {
  return tools.length ? `${callLead(tools)}\n${CALL_GUIDE}` : "";
}

/**
 * The note for a toolset given to an agent that has no Unreal MCP server the node starts.
 * Sent to the client when the node opens.
 * @param {string} tool
 * @param {string} agent  the agent's name
 * @returns {string}
 */
export const noServerNote = (tool, agent) =>
  `The tool ${tool} is not offered to ${agent}: it runs inside Unreal Editor and is reached through its MCP server, and ${agent} is given no MCP server named unreal that this harness starts.`;

/**
 * The registered name of a server's `call_tool`.
 * @param {string} server
 * @returns {string}
 */
export const callToolOf = (server) => `${prefixOf(server)}${CALL_TOOL}`;

/**
 * The Unreal servers an agent is given that the node starts.
 * @param {{ mcpServers?: object[] }} definition
 * @param {{ mcpServers?: string[] }} agent
 * @param {{ mcpStdio: boolean }} mcpOptions
 * @returns {string[]}  their names
 */
export function unrealServersOf(definition, agent, mcpOptions) {
  return serversOf(definition, agent, mcpOptions).filter((server) => UNREAL_SERVER_NAME.test(server.name)).map((server) => server.name);
}

/**
 * Turn a failed call's message and a hint into the text Studio's adapter reads: `Error: ` and the message.
 * @param {string} message
 * @returns {string}
 */
export const errorText = (message) => `Error: ${message}`;
