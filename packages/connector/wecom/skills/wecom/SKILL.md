---
name: wecom
description: "WeCom plugin: use WeCom through wecom-cli for contacts, messages, calendar, online meetings, to-dos, mail, WeDrive, docs, online sheets, smart sheets, smart docs, and slides. When the user mentions WeCom or any of these features, or gives a doc.weixin.qq.com or drive.weixin.qq.com link, load this skill first, then read the matching sub-guide from the index."
---

# WeCom plugin

## DSH guidance

- In user-facing replies, call this integration the "WeCom plugin". `wecom-cli` is installed by the WeCom plugin; run it by the absolute path the current runtime context gives, never by bare name. Do not run `npm install -g @wecom/cli`, and do not install or upgrade `wecom-cli` any other way.
- The `wecom-cli` authorization is stored in the default configuration directory on this computer, shared with the `wecom-cli` in the user's own terminal.
- Before the first business command, read the `wecomcli-shared` sub-guide and check authorization as it describes. This section wins over that sub-guide where they conflict: its Step 1 version check needs no install or upgrade; its Step 3 initialization is replaced by the next item.
- When not authorized, first ask the user to open the WeCom plugin page in Plugins, select "Connect WeCom", and scan the QR code with WeCom; recheck authorization after they are done. Run `wecom-cli auth init --noninteractive` only when the user asks to authorize during this conversation: it prints a scan link and a QR code and waits up to 5 minutes for the scan; give the user the scan link. It writes credentials outside the workspace, and the scan is voided if saving is rejected: on the first run, set the Shell tool's `sandbox_permissions` to the narrowest mode that can write outside the workspace and fill in `justification`.
- Run other `wecom-cli` commands in the existing sandbox; set `sandbox_permissions` only when a write of credentials, cache, or logs is rejected.
- When a command returns `errcode` 853004, that is `cli token expired`, it usually means `wecom-cli` obtained a new token but could not write it to the configuration directory outside the workspace, so it returned the original error: the authorization has not expired, and no upgrade is needed. Do not relay the `help_message` in the response to the user and do not ask them to authorize again; set `sandbox_permissions` and `justification` and rerun the same command. Only if 853004 is still returned after the rerun, ask the user to authorize again on the WeCom plugin page.
- Never ask for or print credentials such as a Bot Secret or token.

## Sub-guide index

- `wecomcli-shared`: the authorization check and the output rule shared by all sub-guides (ID-type fields are never exposed); read it before the first `wecom-cli` business command.
- `wecomcli-contact`: search contacts by name, pinyin, English name, or alias, and look up userid, department, and title.
- `wecomcli-message`: list conversations that can receive messages, and send text, Markdown, images, files, voice, or video to a direct or group chat.
- `wecomcli-calendar`: calendar events without an online meeting link, meeting room booking, and free/busy lookup; when the user only says "have a meeting" or "set up a meeting", follow the disambiguation flow in this guide or `wecomcli-meeting` and ask first; do not create anything directly.
- `wecomcli-meeting`: creating, querying, minutes, transcripts, updating, and canceling online meetings that carry a meeting number or join link; the same disambiguation rule applies.
- `wecomcli-todo`: creating, completing, filtering, and editing to-dos.
- `wecomcli-email`: sending, receiving, searching, and reading mail; use it to send a calendar or meeting invitation only when the user explicitly mentions email or mail.
- `wecomcli-disk`: listing, searching, metadata, location, upload, download, and renaming of files in WeDrive (cloud drive, shared spaces); reading and writing the content of online docs belongs to the matching doc sub-guide.
- `wecomcli-media`: download a media file by media_id, or upload a local file to get a media_id; it only moves files and does not parse their content.
- `wecomcli-doc-manage`: searching all kinds of documents (including recently viewed), renaming, member permissions, and join rules.
- `wecomcli-smartpage`: smart docs; use it when the user only says "document", "new document", or "turn this into a document" without a type, and for importing .md files as documents.
- `wecomcli-doc`: doc documents; use it only when the user explicitly says doc, docx, word, online doc, or office document, or gives a `doc.weixin.qq.com/doc/` link.
- `wecomcli-smartsheet`: smart sheet records, fields, views, charts, and styles; the default when the user does not explicitly say "online sheet".
- `wecomcli-sheet`: online sheets; use it when the user explicitly says "online sheet" or "excel sheet", wants to import CSV or Excel, or gives a `doc.weixin.qq.com/sheet/` link.
- `wecomcli-pptx`: generating and editing online slides, or importing a local .ppt or .pptx as an online document; to only read the content of a local PPT, use `wecomcli-media` instead.

## Opening a sub-guide

- A sub-guide is not a standalone skill; do not load it with the `skill` tool. Open `skills/<name>/SKILL.md` in this skill's directory with the file-reading tool.
- A skill that a sub-guide mentions by name (for example "the wecomcli-shared skill" or "switch to the wecomcli-meeting skill") is `skills/<name>/SKILL.md`; open it the same way.
- A relative path inside a sub-guide (for example `references/...` or `../wecomcli-calendar/...`) is relative to that sub-guide's own directory `skills/<name>/`.
