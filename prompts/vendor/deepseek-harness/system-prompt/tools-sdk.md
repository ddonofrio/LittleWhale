---
name: PTC tools SDK
source: packages/core/tool-executor-ptc/src/ts-types.ts:308, packages/core/tool-executor-ptc/src/ts-types.ts:251, packages/core/tool-executor-ptc/src/ts-types.ts:261, packages/core/tool-executor-ptc/src/ts-types.ts:280, packages/core/tool-executor-ptc/src/index.ts:30
kind: system-section
used: Registered as section `tools:sdk` (order TOOLS_SDK, 5000) through `ctx.tools.setExecutor()` when the PTC executor is selected; rebuilt each step from the tools visible to the agent.
---

## Writing code for run_code

`run_code` takes two required arguments: `code`, {{programDescription}}, and `description`, a short summary of what the program does. The declarations below are SDK bindings for this program. A declaration does not make its name a directly callable tool; only names supplied as separate tool schemas may be called directly.{{bashExample}}

Inside the program:

- Call tools as `await tools.name(args)` — quoted access for exotic names: `tools["my-tool"](args)`. Every call resolves to its declared value, which may be an Image. Tool arguments must be lossless JSON.
- A FAILED tool call rejects with `ToolCallError`, whose `toolName` identifies the failed tool and whose `message` is human-readable — `try/catch` it to handle and continue.
- Independent read-only calls MAY overlap under `Promise.all` (safe calls run concurrently; mutating calls run alone, in submission order). Sequence dependent work with `await`.
- Show selected values and images with `inspect(...values)`; every other intermediate result stays out of the conversation, so extract just what you need.

Program-only SDK bindings:

```ts
type JsonValue = null | boolean | number | string | JsonValue[] | { [key: string]: JsonValue }

declare class Image { private constructor(); readonly attachmentId: string; readonly path: string; readonly width: number; readonly height: number; }

declare function inspect(...values: unknown[]): void;

interface ToolArgsMap {
{{toolArgsMembers}}
}

interface ToolOutputMap {
{{toolOutputMembers}}
}

type ToolName = keyof ToolOutputMap

declare class ToolCallError extends Error {
  readonly name: "ToolCallError";
  readonly toolName: ToolName;
}

declare const tools: {
  [K in ToolName]: (args: ToolArgsMap[K]) => Promise<ToolOutputMap[K]>;
}
```

## {{programDescription}} when the runtime program format is function-body

the body of an async TypeScript function (erasable syntax only — no `enum` or namespaces; type annotations are advisory, the code runs type-stripped)

## {{programDescription}} for other program formats

the program to execute

## {{bashExample}} when a `bash` tool with `command` (and optionally `description`) is declared and its schema accepts the example

 When no separate `bash` schema is supplied, invoke a declared `bash` binding inside `run_code`:

`run_code({ code: "inspect(await tools.bash({ command: 'pwd' }))", description: "Show current directory" })`

When the `bash` schema requires `description`, the example program is instead:

`run_code({ code: "inspect(await tools.bash({ description: 'Show current directory', command: 'pwd' }))", description: "Show current directory" })`

## {{bashExample}} otherwise

Empty.

## Placeholders

{{toolArgsMembers}}: for each visible tool in name order, its description as a JSDoc comment followed by `  name: <TypeScript type of its parameter schema>;`. When no tools are visible the interface renders as `interface ToolArgsMap {}`.
{{toolOutputMembers}}: for each visible tool in name order, `  name: <TypeScript type of its output schema>;` (`Image` for `read_image`, `Image | ...` for `cua`). When no tools are visible the interface renders as `interface ToolOutputMap {}`.
