---
name: Unreal GameTemplateTools toolset
source: studio/backend/integrations/unreal/unsloth_game_tools.py:131
kind: tool
used: Installed by Studio into an Unreal project and exposed to the chat model through Epic's Unreal MCP toolset registry (unsloth_game_tools.GameTemplateTools) when the Unreal integration is enabled.
---

Starts a playable game from Epic's own Blueprint templates (the New Project dialog's): a drivable car with
physics, input and camera ('vehicleadv'), or a walking character ('thirdperson', 'firstperson', 'topdown').
Use it instead of building a player pawn, input or vehicle physics by hand. Typical order: add_game_template,
set_level_game_mode, build the level, place_player_start, save, StartPIE, get_play_state.

## list_game_templates

Lists the game templates this engine ships.

Returns:
    JSON: {template: {"game_mode": class path, "example_level": level, "plugins": [...]}}.

Parameters: none.

## add_game_template

Adds a template's content (Blueprints, meshes, input, its example level) to this project; files already
in the project are kept. Usable at once, no editor restart, unless restart_required says otherwise.

Returns:
    JSON: game_mode (pass it to set_level_game_mode), example_level, files_copied, plugins_enabled (added to
    the .uproject by this call), plugins_not_running and restart_required (true while a plugin the template
    needs is not running in this editor and its game mode does not load: restart the editor first).

- template (required): A name from list_game_templates, e.g. 'vehicleadv' (car) or 'thirdperson'.

## set_level_game_mode

Sets the open level's GameMode override (World Settings), which decides the pawn the player gets.

Returns:
    The game mode class path now set on the level.

- game_mode_class (required): Class path from add_game_template, e.g.
    '/Game/VehicleTemplate/Blueprints/BP_VehicleAdvGameMode.BP_VehicleAdvGameMode_C'.

## place_player_start

Puts the player start on the ground at (x, y), facing yaw degrees (0 = +X), replacing any other.
Traces down to the real ground (roads, floors, landscape) so the player never spawns inside geometry.

Returns:
    JSON with the start's location, the actor it stands on, and how many old starts it replaced.

- x (required): World X in cm.
- y (required): World Y in cm.
- yaw (required): Facing direction in degrees.

## get_play_state

Reports what the player got in the running Play In Editor session: game mode, possessed pawn, its location
and speed, and the player starts the game mode can see. Call it after StartPIE before calling a game playable.

Returns:
    JSON: {"playing", "game_mode", "controller", "pawn_class", "pawn_location", "pawn_speed",
    "player_starts", "game_mode_picks"}.

Parameters: none.

## set_vehicle_input

Drives the player's vehicle in a running Play In Editor session, for a test drive: set throttle, wait a
few seconds, then get_play_state to see it moved. Inputs stay until changed.

Returns:
    The vehicle movement component that received the input.

- throttle (required): 0..1.
- steering (required): -1 (left) .. 1 (right).
- brake (required): 0..1.

## Notes

The toolset and its tools are defined as Python docstrings; Epic's toolset registry builds the model-facing descriptions and parameter schemas from them, so the exact rendering is up to Unreal.
