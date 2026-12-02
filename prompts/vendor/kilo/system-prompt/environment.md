---
name: Environment block
source: packages/opencode/src/kilocode/system-prompt.ts:20
kind: system
used: Added to the system prompt of every agent turn after the agent or provider prompt, followed by the project references block when references with descriptions are configured.
---

You are powered by the model named {{input.model.api.id}}. The exact model ID is {{input.model.providerID}}/{{input.model.api.id}}
Here is some useful information about the environment you are running in:
<env>
  Is directory a git repo: {{input.ctx.project.vcs === "git" ? "yes" : "no"}}
  Platform: {{process.platform}}
  Today's date: {{new Date().toDateString()}}
  Project config: .kilo/command/*.md, .kilo/agent/*.md, kilo.json, AGENTS.md. Put new commands and agents in .kilo/. Do not use .kilocode/ or .opencode/.
  Global config: {{Global.Path.config}}/ (same structure)
  Default shell: {{ctx.shell}}
</env>

## Default shell line

The `Default shell` line (packages/opencode/src/kilocode/editor-context.ts:18) appears only when the editor context reports a shell.

## Project references (packages/opencode/src/session/system.ts:133)

Project references provide additional directories that can be accessed when relevant.
<available_references>
  <reference>
    <name>{{reference.name}}</name>
    <path>{{reference.path}}</path>
    <description>{{reference.description}}</description>
  </reference>
</available_references>
