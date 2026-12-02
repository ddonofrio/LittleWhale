---
name: workflow tool
source: packages/workflow/tool-workflow/src/index.ts:334, packages/workflow/tool-workflow/src/index.ts:160
kind: tool
used: Registered by the tool-workflow plugin (as `workflow` by default, or the configured toolName) so the model can run a JavaScript script that orchestrates many subagents.
---

Run a JavaScript workflow script that orchestrates subagents at scale. Use this for work that fans out across many independent pieces — an audit over many files, a migration, multi-angle research, adversarial verification of findings — where you write the orchestration as a script instead of delegating turn by turn.

Script-body hooks:
- `agent(prompt, opts?): Promise<any>` — run one subagent to completion. Without `opts.schema` it resolves to the child's final text; with `opts.schema` (an object-rooted JSON Schema using ONLY type/properties/required/additionalProperties/items/enum/const/oneOf) it resolves to the validated object. Resolves `null` when the child fails (filter with `.filter(Boolean)`). Other opts: `label` (display), `phase` (progress group), and independent `provider`/`model` LLM target overrides.
- `pipeline(items, ...stages): Promise<any[]>` — run each item through the stages independently with NO barrier between stages (prefer this for multi-stage work). Each stage receives `(prev, item, index)`. A stage throw drops that ITEM to `null` and skips its remaining stages.
- `parallel(thunks): Promise<any[]>` — run zero-argument functions concurrently and await ALL of them (a barrier; use only when a stage genuinely needs every prior result together). A throwing thunk resolves to `null`.
- `phase(title)` — start a progress phase; `log(message)` — narrate progress; `args` — the tool call's `args` input, verbatim.

Misused hooks (bad arguments, unknown options, unsupported schemas, tripped caps) end the whole script instead of producing `null`. The script has no filesystem, network, timer, or Node.js APIs; the agents do the work.

## Parameters

- script: The plain JavaScript body, not TypeScript and without an `export const meta` statement; top-level await is allowed. End with `return <value>`; the JSON-serializable value is this tool's result.
- meta: The workflow identity as plain JSON, not code.
  - name: Short kebab-case workflow name.
  - description: One-line description of what the workflow does.
  - whenToUse: Optional guidance on when this workflow applies.
  - phases: Optional phase declarations matched by phase() calls.
    - title: The phase title phase() calls match by exact string.
    - detail: Optional one-line description of the phase.
    - provider: Optional provider override this phase is expected to use.
    - model: Optional model override this phase is expected to use.
- args: Optional JSON input exposed to the script as the `args` global (wrap a bare list as a field, e.g. {"files": [...]}).
- run_in_background (when enableRunInBackground is on, the default): Run as a background job: return a job id immediately instead of waiting; the return value arrives with the completion notice.
