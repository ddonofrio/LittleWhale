---
name: dingtalk
description: "DingTalk plugin: use DingTalk through dws for calendar and meeting rooms, to-dos, group chats and bots, contacts, docs, DingTalk Drive, wiki, AI tables, mail, AI minutes, approvals, attendance, work logs, whiteboards, AI search, and event listening. When the user mentions DingTalk or any of these features, or gives a DingTalk link such as alidocs.dingtalk.com, load this skill first, then read the matching sub-guide from the index."
---

# DingTalk plugin

## DSH guidance

- In user-facing replies, call this integration the "DingTalk plugin". `dws` is downloaded by the DingTalk plugin; run it by the absolute path the current runtime context gives, never by bare name. Do not install or upgrade `dws` with npm, the official install script, or `dws upgrade`, and do not run `dws skill setup` to install skills into an agent directory.
- The `dws` sign-in is stored in `~/.dws` and the system keychain on this computer, shared with the `dws` in the user's own terminal. Do not run `dws auth logout` unless the user asks.
- This section wins over any sub-guide that conflicts with it.
- Check the sign-in state only with `dws auth status --readonly --format json`, including when a sub-guide says to run `dws auth status`. A check without `--readonly` writes to `~/.dws`; when the file sandbox rejects that write it reports a signed-in user as "not signed in", so it is not evidence.
- Only when the check above returns `authenticated: false`, or a command clearly says the sign-in has expired, ask the user to open the DingTalk plugin page in Plugins, select "Connect DingTalk", and finish authorization; continue after they are done. Run `dws auth login --no-browser` only when the user asks to sign in during this conversation: it prints the authorization link on stderr, then waits up to 6 minutes; give the user the full link. The authorization callback address is `127.0.0.1`, so the user must open the link in a browser on this computer. It writes credentials outside the workspace, and the authorization is voided if saving is rejected: on the first run, set the Shell tool's `sandbox_permissions` to the narrowest mode that can write outside the workspace and fill in `justification`.
- Run other `dws` commands in the existing sandbox first. Every command that reads DingTalk data writes a lock file under `~/.dws`: when a command fails because it cannot open the lock file or cannot write credentials, cache, or logs, the file sandbox rejected the write; the user is not signed out, so do not ask them to reconnect. Set `sandbox_permissions` and `justification` and rerun the same command. After this rejection has happened once in the conversation, set them on the first run of every later command that reads DingTalk data.
- When the sign-in or a command reports that the organization has not turned on CLI data access, tell the user an organization admin must turn on CLI access in the DingTalk developer console; they can also request it from the admin on the authorization page.
- Never ask for or print credentials such as a token, refresh token, or Client Secret.

## Sub-guide index

- `dingtalk-shared`: the global execution contract and cross-product navigation; read it first for a generic mention of DingTalk, cross-product orchestration, a link whose type you need to work out, or an unclear product boundary.
- `dingtalk-calendar`: calendar events, meeting rooms, free/busy, and attendees; starting and controlling video meetings is in `dingtalk-misc`.
- `dingtalk-todo`: creating, assigning, completing, and querying to-dos, and recurring to-dos.
- `dingtalk-chat`: sending, receiving, and searching group chats and messages, creating and managing groups, bots and webhooks, group files.
- `dingtalk-contact`: exact contact lookup: details, department, and title by userId, and finding a user by full phone number; fuzzy lookup by name is in `dingtalk-aisearch`.
- `dingtalk-aisearch`: AI search: find people by meaning, and search across sources by topic or behavior.
- `dingtalk-doc`: finding, reading, and writing DingTalk online docs, blocks, comments, attachments, import and export, versions, templates, permissions, and sharing.
- `dingtalk-drive`: files in DingTalk Drive and doc spaces: find, recent documents, upload and download, move, rename, delete, permissions, and sync with a local folder.
- `dingtalk-wiki`: wikis and spaces: create, find, members, organizing nodes in a wiki, and activity.
- `dingtalk-aitable`: AI tables (multi-dimensional tables): creating tables, records and fields, filters, sorting and formulas, import and export, dashboards, and data sync.
- `dingtalk-mail`: DingTalk mail: send, receive, search, reply, forward, and attachments.
- `dingtalk-minutes`: AI minutes: summaries, transcripts, action items, recordings, mind maps, and sharing permissions.
- `dingtalk-event`: long-lived listening for events such as personal messages, approvals, call invitations, to-dos, and interactive cards.
- `dingtalk-aicard`: creating, editing, and validating DingTalk AI card (A2UI) JSON offline.
- `dingtalk-tag`: creating, querying, editing, publishing, and deleting digital employees.
- `dingtalk-misc`: a collection of low-frequency products: approvals, smart contracts, attendance, livestreams, DING messages, the open platform, Agoal goals, work-log reports, spreadsheets, whiteboards, the skill market, the organization brain, Markdown and HTML files, behavior authorization, and multi-organization profiles.

## Opening a sub-guide

- A sub-guide is not a standalone skill; do not load it with the `skill` tool. Open `guides/<name>/SKILL.md` in this skill's directory with the file-reading tool.
- A skill that a sub-guide mentions by name (for example "go to dingtalk-misc" or "read dingtalk-shared first") is `guides/<name>/SKILL.md`; open it the same way.
- A relative path inside a sub-guide (for example `references/...` or `../dingtalk-shared/SKILL.md`) is relative to that sub-guide's own directory `guides/<name>/`. Scripts there (for example `scripts/calendar_today_agenda.py`) are in that directory too; run them by their full path.
