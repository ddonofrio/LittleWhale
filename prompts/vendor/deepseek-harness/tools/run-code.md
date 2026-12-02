---
name: run_code tool
source: packages/core/tool-executor-ptc/src/ptc.ts:771, packages/core/tool-executor-ptc/src/ptc.ts:52, packages/core/tool-executor-ptc/src/ptc.ts:99, packages/core/tool-executor-ptc/src/run-code.ts:37
kind: tool
used: Tool schema sent to the model in PTC (programmatic tool calling) mode, where tools are called from a TypeScript program instead of directly.
---

{{flavorDescription}} {{executionInstructions}} Each program starts in the Session's current directory. Running programs keep their initial directory.

## When the runtime enforces a sandbox (appended to the description)

 A sandbox escalation approves this complete program for one execution only. Nested tools retain their own policies and approvals. Request wider access only after evidence of a denial. Earlier effects may already have completed: inspect them before explicitly retrying. Programs are never replayed automatically.

## flavorDescription: default program format (TypeScript REPL statements)

Execute a TypeScript program against the available tools. Takes two required arguments: `code`, the program to execute, and `description`, a short summary of what the program does. Call tools as `await tools.name(args)` per the declarations in the system prompt. Show selected text and images with inspect(...values).

## flavorDescription: function-body program format

Execute a TypeScript program against the available tools. Takes two required arguments: `code`, the BODY of an async function (erasable syntax only; top-level `await` and `return` work), and `description`, a short summary of what the program does. Call tools as `await tools.name(args)` per the declarations in the system prompt. Show selected text and images with inspect(...values).

## flavorDescription: registered program tool (createRunCodeTool)

{{options.description}}

## Parameters

- code (default program format): The TypeScript program to execute, following this tool's execution instructions.
- code (function-body program format): The program: the body of an async TypeScript function.
- description: Clear, concise description of what this program does in active voice, 5-10 words (shown in the UI). Examples: "Count TODO markers across packages"; "Read failing test and its fixture"; "Rename config key in every cordis.yml".
- timeoutMs (when the runtime declares a timeout): Positive elapsed-time budget in milliseconds, including nested tool and approval waits. Default {{runtime.timeout.defaultMs}}; capped at {{runtime.timeout.maxMs}}. Zero does not disable the deadline.
- sandbox_permissions (when the runtime enforces a sandbox): Wider sandbox mode for this complete program execution; requires justification and approval. (one of: workspace-write, danger-full-access)
- justification (when the runtime enforces a sandbox): Reason this complete program needs wider access, shown to the user for approval. Use the language of the user’s current request.

## Placeholders

{{executionInstructions}}: the mounted PTC runtime's `executionInstructions` (for the Node runtime, defined in packages/ptc-runtime/ptc-runtime-node/src/execution.ts; empty for the base runtime, in which case the space before it is omitted). The Node runtime texts are in run-code-execution-instructions.md.
{{options.description}}: caller-supplied capability instructions passed to createRunCodeTool (the tool name is also caller-supplied instead of run_code); no caller exists in the repository.
