---
name: Plan file reminder
source: packages/opencode/src/kilocode/session/prompt.ts:570
kind: system
used: Appended as a synthetic part of the latest user message on every turn of a planning agent, after the native plan mode prompt; the lines are joined with newlines.
---

<system-reminder>
## Plan File
{{info}}
Use the chosen plan path as the main plan file. Do not write or edit other files unless the user explicitly asks and your permissions allow it.
Project/user instructions about plan location (for example plans/ or .plans/) are authorized when permissions allow them; they do not conflict with this reminder. When finalizing, call plan_exit with the path of the plan file you wrote.
In the visible final response, cite the saved plan path as an inline code span so the client can open it as a document. Cite other user-facing files you create the same way instead of pasting the full file into chat.
{{vscode line}}
{{follow-up line}}
</system-reminder>

## {{info}} when a plan file was already saved

The current saved plan file is {{target}}. Read and edit this file when refining the plan.

## {{info}} when no plan file was saved yet

Use any exact plan file path from user or project instructions unchanged. If only a directory is specified, create the plan there; otherwise create it in {{dir}}. For generated filenames, use {{time}}-<concise-kebab-case-suffix>.md, choosing the suffix from the plan details, for example {{time}}-database-cache-plan.md.

## {{vscode line}} only when the client is vscode

When the plan is ready for user review, call open_plan with the saved path before calling plan_exit.

## {{follow-up line}} when the client supports the plan follow-up

When the plan is implementation-ready, write the main plan file and call plan_exit. Do not ask the user to choose between finalizing and refining in chat; the client follow-up after plan_exit asks whether to implement the saved plan or keep refining.

## {{follow-up line}} otherwise

Before creating or updating the plan file, or calling plan_exit, ask the user to choose exactly one of: "Finalize and save the plan" or "Continue refining". If the user chooses to finalize, write the main plan file, then call plan_exit.
