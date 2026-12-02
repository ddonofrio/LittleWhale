---
name: tmux location
source: packages/context/tmux-context/src/index.ts:184, packages/context/tmux-context/src/index.ts:175
kind: context
used: Appended by the tmux-context plugin as a user-role message before the first step of a turn (agent/pre-step) when the harness runs inside a tmux pane and the location changed since the last reading; it is not a `ctx.systemPrompt.context` registration.
---

tmux location (turn {{turn}}):
session {{sessionName}}, window {{windowIndex}} {{JSON.stringify(windowName)}}, pane {{paneIndex}} {{paneId}}
window active={{windowActive}}, pane active={{paneActive}}, layout {{windowLayout}}

## Placeholders

{{turn}}: the turn number.
{{sessionName}}, {{windowIndex}}, {{windowName}}, {{paneIndex}}, {{paneId}}, {{windowActive}}, {{paneActive}}, {{windowLayout}}: the tmux format values `#{session_name}`, `#{window_index}`, `#{window_name}`, `#{pane_index}`, `#{pane_id}`, `#{window_active}`, `#{pane_active}`, `#{window_layout}` for the harness's own pane.
