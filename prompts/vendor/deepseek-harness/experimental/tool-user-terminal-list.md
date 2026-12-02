---
name: user_terminal_list
source: packages/experimental/terminal-panel/src/tools.ts:86
kind: tool
used: Offered to the model when the terminal-panel plugin is loaded with readUserTerminals enabled.
---

List the terminals the user controls in the side panel beside this conversation, including terminals the user took over from you: id, title, start directory, and whether a command is running (yes | no | unknown). Runs nothing. You cannot type into these terminals; open your own with terminal_open.

## Parameters

(none)
