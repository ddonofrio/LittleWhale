---
name: Unreal LevelSaveTools toolset
source: studio/backend/integrations/unreal/unsloth_level_tools.py:22
kind: tool
used: Installed by Studio into an Unreal project and exposed to the chat model through Epic's Unreal MCP toolset registry (unsloth_level_tools.LevelSaveTools) when the Unreal integration is enabled.
---

Saves the level open in the editor, including a never-saved (Untitled, /Temp/...) level, and
every other unsaved asset. Call save_current_level_as once for a new level, then save_current_level.
Save before starting Play In Editor: PIE on a never-saved World Partition level (the default Open
World template) can crash the editor (UE 5.8 'Levels mismatch' assertion), losing everything unsaved.

## get_current_level_path

Returns the package path of the open level; '/Temp/...' means it has never been saved.

Returns:
    The level package path, e.g. '/Game/Maps/MyLevel' or '/Temp/Untitled_1'.

Parameters: none.

## save_current_level_as

Saves the open level, with all its actors, as a new level asset and switches to it.

Returns:
    The saved level path.

- level_path (required): Asset path under /Game, e.g. '/Game/Maps/NeonCity'. Must not already exist.

## save_current_level

Saves the open level and every other unsaved asset. A never-saved level needs
save_current_level_as first.

Returns:
    The saved level path.

Parameters: none.

## Notes

The toolset and its tools are defined as Python docstrings; Epic's toolset registry builds the model-facing descriptions and parameter schemas from them, so the exact rendering is up to Unreal. One file per toolset because the model reaches these tools through Unreal's describe_toolset and call_tool.
