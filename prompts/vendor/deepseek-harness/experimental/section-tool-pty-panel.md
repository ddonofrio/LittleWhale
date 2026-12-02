---
name: Visible terminals guidance (tool:pty-panel)
source: packages/experimental/terminal-panel/src/index.ts:25, packages/experimental/terminal-panel/src/index.ts:38
kind: system-section
used: Added to the system prompt when the terminal-panel plugin registers its sidebar terminal backend.
---

Terminals you open with terminal_open appear in the user's side panel. The user can watch them and type into them; once the user types into one, you can only read it, and terminal_close then only removes it from your terminal list while its shell and processes keep running for the user. Use visible terminals for long-running processes the user should see, such as dev servers and watchers; keep using bash for short commands whose output you need now. Commands in these terminals run in the session sandbox and cannot request more access; when one is denied permission, run it with bash instead. Never type passwords or one-time codes; ask the user to enter them in the terminal.
