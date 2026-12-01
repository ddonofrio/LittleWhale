---
name: tencent-meeting
description: "Tencent Meeting plugin: use Tencent Meeting through tmeet for creating and querying meetings, invitee management, recordings and transcripts, smart minutes and Yuanbao minutes, meeting reports, in-meeting control, and event subscriptions. When the user mentions Tencent Meeting, a meeting number, a meeting recording, or minutes, load this skill first, then read the tmeet-skill sub-guide."
---

# Tencent Meeting plugin

## DSH guidance

- In user-facing replies, call this integration the "Tencent Meeting plugin". `tmeet` is installed by the Tencent Meeting plugin; run it by the absolute path the current runtime context gives, never by bare name. Do not run `npm install -g @tencentcloud/tmeet`, and do not install or upgrade `tmeet` any other way.
- The `tmeet` sign-in is stored in the default configuration directory on this computer, shared with the `tmeet` in the user's own terminal. Do not run `tmeet auth logout` unless the user asks.
- Before the first `tmeet` business command, read the `tmeet-skill` sub-guide. This section wins over that sub-guide where they conflict: skip the install check in its "Installation and initialization" section; skip the requirement to run `scripts/agent_init.py`, which DSH does not provide and `tmeet` does not depend on.
- When a command says you are not signed in or must sign in again (for example `user config is empty`, `user identity expired`, or `refresh token failed`), first ask the user to open the Tencent Meeting plugin page in Plugins, select "Connect Tencent Meeting", and finish authorization; continue after they are done. Run `tmeet auth login --no-browser` only when the user asks to sign in during this conversation: it prints the authorization link first, then waits up to 5 minutes; give the user the full link. It writes sign-in credentials outside the workspace, and the authorization is voided if saving is rejected: on the first run, set the Shell tool's `sandbox_permissions` to the narrowest mode that can write outside the workspace and fill in `justification`.
- Run other `tmeet` commands in the existing sandbox; set `sandbox_permissions` only when a write of credentials, locks, or logs is rejected.
- Never ask for or print credentials such as an AccessToken or RefreshToken.

## Sub-guide index

- `tmeet-skill`: usage of the official Tencent Meeting CLI, covering all commands, the rules for choosing a query command, safety rules, operations that need a second confirmation from the user, and common errors; read it before the first `tmeet` business command. Parameters and examples for the meeting, recording, report, contacts, in-meeting control, minutes, app info, event, and troubleshooting modules are in its `references/`.

## Opening a sub-guide

- A sub-guide is not a standalone skill; do not load it with the `skill` tool. Open `skills/tmeet-skill/SKILL.md` in this skill's directory with the file-reading tool.
- A relative path inside the sub-guide (for example `references/tmeet-meeting.md`) is relative to the sub-guide's own directory `skills/tmeet-skill/`.
