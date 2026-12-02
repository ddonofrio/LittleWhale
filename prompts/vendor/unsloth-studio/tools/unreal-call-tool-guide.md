---
name: Unreal call_tool guide
source: studio/backend/integrations/unreal/__init__.py:37
kind: tool
used: Appended to the description of the built-in Unreal MCP server's call_tool, so every chat with Unreal enabled sees it.
---

Unreal tips: call tools by their short name with toolset_name (describe_toolset lists them); pass every parameter in
the schema, null for optional objects. For a playable game start from Epic's templates:
unsloth_game_tools.GameTemplateTools add_game_template, then set_level_game_mode and place_player_start; do not
build a player pawn, input or vehicle physics by hand. Save with unsloth_level_tools.LevelSaveTools
(save_current_level_as once, then save_current_level) before StartPIE: Play In Editor on a never-saved level can crash
the editor. After StartPIE, check get_play_state (and set_vehicle_input for a car) before calling the game playable.
In execute_tool_script define run(); only json, math, re, time, copy and datetime import (no random). Never delete
existing /Game folders unless the user asks.
