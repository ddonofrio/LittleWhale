---
name: Runtime-context snapshot wrapper
source: packages/core/agent-loop/src/runtime-context.ts:79, packages/core/agent-loop/src/runtime-context.ts:18
kind: context
used: Sent by the agent loop as a user-role message before a model step whenever the joined text of all registered runtime contexts (`ctx.systemPrompt.context(...)`) differs from the last snapshot the Session retained.
---

## First snapshot in a Session

<system-reminder>
The following information describes your current session:

{{contexts}}
</system-reminder>

## Later snapshots

<system-reminder>
The following information describes your current session. It replaces earlier versions of this context, including any retained in conversation summaries.

{{contexts}}
</system-reminder>

## When no runtime context remains

<system-reminder>
Current runtime context: none. Earlier runtime-context snapshots no longer apply.
</system-reminder>

## Placeholders

{{contexts}}: the non-empty rendered runtime contexts in ascending order (working directory 100, sandbox policy 110, approval policy 115, subagent delegation 120, harness source 200, Web surface 210, plugin CLIs 220, plus any others), joined with blank lines; any `</system-reminder>` inside is escaped as `<\/system-reminder>`.
