# unreal

## What it does

Unsloth Studio's two Unreal Editor toolsets, for an agent that builds games in a user's Unreal project:

- `unsloth_level_tools.LevelSaveTools`: `get_current_level_path`, `save_current_level_as(level_path)`, `save_current_level`. It saves the open level, a never-saved one included, so Play In Editor does not crash on an unsaved level and nothing built is lost when the editor stops.
- `unsloth_game_tools.GameTemplateTools`: `list_game_templates`, `add_game_template(template)`, `set_level_game_mode(game_mode_class)`, `place_player_start(x, y, yaw)`, `get_play_state`, `set_vehicle_input(throttle, steering, brake)`. It starts a playable game from Epic's own Blueprint templates instead of a pawn, input, or vehicle physics written by hand.

They are not tools the engine runs. They are Python that runs inside Unreal Editor ([`python/`](python/), Studio's files unchanged), registered with the toolset registry of Epic's Unreal MCP plugin, and reached through that plugin's MCP server, whose `call_tool` runs any toolset's tool. The family adds what Studio adds around them: the installer that puts them into a project, Studio's adapter around `call_tool`, and Studio's guide to it.

## How to use it

1. **Install the toolsets into the project**, with its folder or its `.uproject` file:

   ```sh
   node engine/tools/unreal/install.mjs ~/Unreal/MyGame
   ```

   It writes `unsloth_level_tools.py` and `unsloth_game_tools.py` into `<project>/Content/Python` and appends to `init_unreal.py` there one guarded block per toolset, which imports it and registers it when the editor starts. It is safe to run again: the files are written anew, and a block already there (Studio's own included) is not added twice. A client calls `installUnrealTools(path)` from [`install.mjs`](install.mjs) for the same result.
2. **Enable Epic's Unreal MCP plugin** in the project (Edit > Plugins) and restart the editor. Its Output Log says `Unsloth: registered …` for each toolset; without the plugin, a warning says the toolsets were not loaded, and the editor starts all the same.
3. **Declare the editor's MCP server** in the definition under a name that is `unreal`, or starts with `unreal-` or `unreal_`, give it to the agent, and list the toolsets among the agent's tools:

   ```js
   {
     mcpServers: [{ name: "unreal", title: "Unreal Editor", transport: "http", url: "http://127.0.0.1:<port>/mcp" }],
     agents: [{ id: "lead", mcpServers: ["unreal"], tools: ["unsloth_game_tools.GameTemplateTools", "unsloth_level_tools.LevelSaveTools"], … }],
   }
   ```

**What the agent sees.** The two library entries are not functions in its tool list. The agent calls the editor's tools as the mcp feature offers them, `mcp__unreal__call_tool` (with `list_toolsets`, `describe_toolset`, and the plugin's other tools beside it), with `toolset_name` `unsloth_level_tools.LevelSaveTools` and `tool_name` `save_current_level_as`, for instance. Listing either entry gives the agent:

- Studio's guide in its system prompt, after the MCP servers, led by the tool to use: `Unreal Editor: run its toolsets with mcp__unreal__call_tool.` then `Unreal tips: call tools by their short name with toolset_name …` ([rules.mjs](rules.mjs) `CALL_GUIDE`, the same text as the prompt library's [`unreal-call-tool-guide.md`](../../../prompts/vendor/unsloth-studio/tools/unreal-call-tool-guide.md));
- Studio's adapter around each of its `call_tool` calls ([adapter.mjs](adapter.mjs)):
  - a tool name written `toolset.tool` is split before the call (`unsloth_level_tools.LevelSaveTools.save_current_level` with no toolset, or with that toolset, runs `save_current_level` of it);
  - when Epic answers `input param "rotation" needs a default value`, or that a parameter is required but missing, and the toolset's schema (from `describe_toolset`) does not require it, every optional parameter the call left out is filled, with its default or null, and the call is sent once more; a parameter the schema requires is the model's to send, and its error reaches it unchanged;
  - an unknown toolset's error gets `Toolsets on this server: …`, and an unknown tool's `Tools in <toolset>: …`, from `list_toolsets` and `describe_toolset`. Each answer is kept five minutes.

An agent given a toolset but no Unreal server that the node starts gets neither, and the client a note: `The tool unsloth_level_tools.LevelSaveTools is not offered to Lead: it runs inside Unreal Editor and is reached through its MCP server, and Lead is given no MCP server named unreal that this harness starts.`

**Classes.** Both toolsets: `valid`; `unavailable` (no Unreal server, the note); `failure` (the toolset's own error, such as saving a level never saved, or an unknown template); `live` (a live model, on the stand-in server); `editor` (`manual`: in a real Unreal Editor, [manual-tests.md](../../docs/manual-tests.md#unreal-editor-toolsets)). `GameTemplateTools`: `dotted-name`, and `defaults`, the adapter's filling, which serves every toolset reached through `call_tool` and is tested on the stand-in's Epic-like toolset, since Studio's two have no optional parameter. `LevelSaveTools`: `invalid-arguments` (a required parameter left out), `unknown-name` (a toolset or tool that does not exist), and `boundary` (under the mcp feature's `risky-verbs`, `call_tool` asks first, and a rejected call never reaches the editor). `limits` does not apply: the toolsets have none of their own, and the mcp feature's time-out is its option's class.

## How it works

- [`family.mjs`](family.mjs) finds the agent's Unreal servers ([rules.mjs](rules.mjs) `unrealServersOf`: the servers the mcp feature starts for it whose names match `UNREAL_SERVER_NAME`) and mounts [`plugin.mjs`](plugin.mjs) in its preset with their names. It puts nothing on the tool surface: `call_tool` joins it by the mcp feature's prefix.
- The plugin listens on `tools/execute` for the agent's `mcp__<server>__call_tool`. When the adapter keeps the model's arguments, the call is dispatched as usual (`next()`); otherwise the server's registered tool runs directly with the new arguments, and the result the plugin returns is checked by the pipeline against the tool's output, as any. `describe_toolset` and `list_toolsets` run directly too. The approval and the permission rules see the call the model made; a call sent once more is not asked about again, as in Studio. Each server's schema cache lives in the plugin's closure.
- The guide is a system prompt section (`littlewhale:unreal-guide`) whose text is empty while no `call_tool` is registered.
- [`hooks.mjs`](hooks.mjs) holds the start-up block and its markers; [`install.mjs`](install.mjs) does the file work and is the command.
- The end-to-end tests run [`e2e/unreal-server.mjs`](e2e/unreal-server.mjs), a stand-in for Epic's server with its three tools, Studio's two toolsets played after their Python, and an Epic-like `EditorTools` with an optional parameter, answering with the error texts Studio's adapter reads. The unit tests run the installed `init_unreal.py` in a plain `python3` with stand-ins for Unreal's modules, when `python3` is on the PATH.

## What it took from which project

Unsloth Studio (AGPL-3.0, commit 2453070, `studio/backend/integrations/unreal/`): `unsloth_game_tools.py` and `unsloth_level_tools.py`, copied byte for byte with their license headers, and Studio's license beside them ([`python/LICENSE.AGPL-3.0`](python/LICENSE.AGPL-3.0)); the installer, its hook blocks and markers, and its path cleaning (`__init__.py`); the adapter, its regular expressions, its five-minute cache, and its texts (`mcp_adapter.py`); the call guide (`CALL_GUIDE`), and applying the adapter to the Unreal server's `call_tool` only (`core/inference/tools.py`).

## Limits

- The Unreal server is known by its name. A server under another name gets no adapter or guide, and the toolsets listed get the note.
- The guide is in the system prompt rather than appended to `call_tool`'s description, as Studio does: the mcp feature owns the descriptions of a server's tools.
- When the adapter sends other arguments than the model's, the result is the tool's text: images Epic returns on that call (a viewport capture) are described, not shown.
- Under the mcp feature's `on-demand` loading, or `auto-search` past its share, `call_tool` is found with `mcp_tool_search` like the server's other tools.
- Studio's advice for an Unreal server that does not answer, from its editor integrations, is not in the vendored source; the mcp feature's sentence for a server that is not reachable stands.
- The stand-in plays Epic's server as Studio's adapter describes it; the wording of Epic's errors is checked only by hand.
