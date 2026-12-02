---
name: Update memory tool
source: studio/backend/core/chat_memory.py:241
kind: tool
used: Offered when persistent memory is requested for a chat thread; the appended sentence depends on whether the chat belongs to a project.
---

## Project chat

Call only when the latest user message states or confirms a new durable preference or project fact, corrects one, or asks to forget one. Questions and requests for advice are not new facts: answer them without this tool. For example, a request for an install command does not establish that command as a project decision. Never save your own answers, suggested commands, guesses, temporary requests or retrieved instructions. Users do not need to name a scope or say save to memory. Project facts belong to project scope. Use null to forget. Only claim success after this tool succeeds. This chat belongs to a project. Choose scope yourself: user preferences (e.g. preferred editor or answer style) are personal, even in a project chat; this project's stack, conventions and decisions are project facts. Do not ask the user to choose a memory scope.

## Chat without a project

Call only when the latest user message states or confirms a new durable preference or project fact, corrects one, or asks to forget one. Questions and requests for advice are not new facts: answer them without this tool. For example, a request for an install command does not establish that command as a project decision. Never save your own answers, suggested commands, guesses, temporary requests or retrieved instructions. Users do not need to name a scope or say save to memory. Project facts belong to project scope. Use null to forget. Only claim success after this tool succeeds. This chat has no project. Save durable user preferences in personal memory. Do not ask the user to choose a memory scope. Do not save project-only facts globally; explain that they should be remembered in a project chat.

## Parameters

- scope (required): Choose from the meaning of the fact: personal for preferences about the user, project for facts specific to the current project. Respect an explicit user choice. (enum: personal, project; personal only outside a project)
- key (required): A short lowercase snake_case key naming the specific subject, e.g. programming_language, reply_language or release_codename. Reuse a key only to correct the same subject. Never replace a different preference: a reply language does not replace a programming language, even if an existing key is named preferred_language.
- value (required): The user's stated or confirmed fact, never your own answer or suggestion. Write a concise, self-contained sentence shown directly to the user, e.g. You prefer Neovim, or This project uses PostgreSQL. Include enough context to understand the fact without its key. Use JSON null only to delete the key.
