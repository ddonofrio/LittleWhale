# Unreal Editor toolsets on the engine

Added the `unreal` tool family ([engine/tools/unreal](../../engine/tools/unreal/README.md)), which runs Unsloth Studio's two Unreal Editor toolsets, `unsloth_game_tools.GameTemplateTools` and `unsloth_level_tools.LevelSaveTools`.

- The toolsets' Python files are copied unchanged, with Studio's license, into `engine/tools/unreal/python/`; `node engine/tools/unreal/install.mjs <project>` puts them into an Unreal project's `Content/Python` and hooks them into its `init_unreal.py`, as Studio's installer does.
- An agent given either toolset and an MCP server named `unreal` (or `unreal-…`, `unreal_…`) reaches them through the mcp feature's `mcp__unreal__call_tool`, with Studio's call guide in its system prompt and Studio's call_tool adapter around its calls: dotted tool names split, optional parameters Epic asks for filled and the call sent once more, real names appended to an unknown toolset's or tool's error. Without such a server, a note says why the toolsets are not offered.
- The end-to-end tests run a stand-in for Epic's Unreal MCP server; the classes that need a real Unreal Editor are manual, with their steps in the new [engine/docs/manual-tests.md](../../engine/docs/manual-tests.md).
