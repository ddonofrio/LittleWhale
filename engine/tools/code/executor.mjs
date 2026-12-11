// The program executor of an agent whose tools are presented as programs (the tool-presentation feature's `ptc`):
// the model is offered one tool, `run_code`, and reaches the agent's other tools from inside a TypeScript program
// as `await tools.<id>(args)`. It is DeepSeek Harness's programmatic tool calling (tool-executor-ptc, MIT) narrowed
// to the agent's tool surface: the SDK the system prompt declares and the functions a program can call are the
// surface's tools under their library ids, and nothing else. DeepSeek Harness's own PTC executor binds every tool
// registered in the scope, so it is not mounted; its public `createRunCodeTool` builds the program tool over the
// surface's definitions, keeping the nested calls' approvals, pre-execute policy, guards, and dispatch logs.
// runtime/tool-surface.mjs installs this executor in ptc mode; this module does not decide when.
import { importDsh } from "../../runtime/dsh.mjs";
import { boundDefinitions, registeredName, sameDefinitions, withDynamic, withParallelLimit } from "../../runtime/surface.mjs";

/** The one tool a program-presented agent calls directly (DeepSeek Harness's `RUN_CODE_NAME`). */
export const RUN_CODE = "run_code";

/**
 * Limits of a program's nested calls: DeepSeek Harness's defaults (tool-executor-ptc/src/config.ts), calls per
 * minute of the program's time-out, and calls running at once. The program's own time-out is the runtime's
 * (ptc-runtime-node: 120 s by default, at most 600 s).
 */
export const PTC_LIMITS = { maxSubCallsPerMinute: 1024, maxParallelSubCalls: 10 };

/**
 * A system-prompt section sent while the agent's tools are programs: only `run_code` may be called directly.
 * Verbatim from DeepSeek Harness, packages/core/tool-executor-ptc/src/index.ts:14 (MIT).
 */
export const PTC_ONLY_INSTRUCTION = "`run_code` is the only tool you can call directly — a tool call naming any other tool fails. Reach every tool the SDK declares below from inside the program.";

/**
 * The description of `run_code` the model reads, by the runtime's program format; the runtime's execution
 * instructions, the working directory, and sandbox guidance are appended by DeepSeek Harness. Verbatim from
 * packages/core/tool-executor-ptc/src/ptc.ts:52-67 (MIT).
 */
export const RUN_CODE_DESCRIPTIONS = {
  statements:
    "Execute a TypeScript program against the available tools. Takes two required arguments: `code`, the program to execute, and `description`, a short summary of what the program does. Call tools as `await tools.name(args)` per the declarations in the system prompt. Show selected text and images with inspect(...values).",
  "function-body":
    "Execute a TypeScript program against the available tools. Takes two required arguments: `code`, the BODY of an async function (erasable syntax only; top-level `await` and `return` work), and `description`, a short summary of what the program does. Call tools as `await tools.name(args)` per the declarations in the system prompt. Show selected text and images with inspect(...values).",
};

/**
 * Why a direct call to a tool other than `run_code` fails, after DeepSeek Harness's `unknown tool "<name>": `.
 * Verbatim from packages/core/tool-executor-ptc/src/index.ts:35 (MIT).
 * @param {string} tool
 * @returns {string}
 */
export function directCallText(tool) {
  return `only \`${RUN_CODE}\` is callable directly — call \`${tool}\` from inside a \`${RUN_CODE}\` program instead`;
}

/** Sent when a program-presented agent's request is built and no program runtime is mounted. */
export const NO_RUNTIME_TEXT = "Programmatic tool calling needs a program runtime (the ptc-runtime row of DeepSeek Harness), and this node has none. Present this agent's tools natively.";

/**
 * The description of `run_code` for a runtime's program format.
 * @param {string | undefined} programFormat
 * @returns {string}
 */
export function runCodeDescription(programFormat) {
  return programFormat === "function-body" ? RUN_CODE_DESCRIPTIONS["function-body"] : RUN_CODE_DESCRIPTIONS.statements;
}

/**
 * A program tool for each distinct binding, built once: building one registers listeners on the preset's context,
 * so a binding seen again reuses its tool.
 * @template T
 * @param {(definitions: object[]) => T} build
 * @returns {(definitions: object[]) => T}
 */
export function programTools(build) {
  const built = [];
  return (definitions) => {
    const known = built.find((entry) => sameDefinitions(entry.definitions, definitions));
    if (known) return known.tool;
    const tool = build(definitions);
    built.push({ definitions, tool });
    return tool;
  };
}

/**
 * The executor of one preset whose agents' tools are programs.
 * @param {import("@deepseek-ai/cordis").Context} ctx  the preset's context
 * @param {{ surface: Record<string, { from: string }>, dynamic?: import("../../runtime/surface.mjs").Dynamic, maxParallel: number, limited: boolean, limits?: { maxSubCallsPerMinute?: number } }} options
 *   `limited`: a feature set `maxParallel`, which then replaces the loop's limit for the program calls of one step;
 *   `limits`: a feature's nested-call rate, over `PTC_LIMITS`; `dynamic`: tools registered while the node runs that
 *   programs reach too (runtime/surface.mjs `withDynamic`)
 * @returns {Promise<object>}  a DeepSeek Harness ToolExecutor
 */
export async function createPtcExecutor(ctx, { surface, dynamic = [], maxParallel, limited, limits }) {
  const rate = limits?.maxSubCallsPerMinute;
  const programLimits = Number.isInteger(rate) && rate >= 1 ? { ...PTC_LIMITS, maxSubCallsPerMinute: rate } : PTC_LIMITS;
  const [{ projectToolSchema, ToolNotFoundError }, { ToolExecutionPipeline, executeToolBatch }, { renderToolsSdk }, { createRunCodeTool }] = await Promise.all([
    importDsh("core/tools/lib/index.js"),
    importDsh("core/tools/lib/pipeline.js"),
    importDsh("core/tool-executor-ptc/lib/index.js"),
    importDsh("core/tool-executor-ptc/lib/run-code.js"),
  ]);
  const tools = ctx.tools;
  const runtime = () => {
    const found = ctx.get("ptcRuntime");
    if (!found) throw new Error(NO_RUNTIME_TEXT);
    return found;
  };
  const programTool = programTools((definitions) => {
    const found = runtime();
    return createRunCodeTool(ctx, { name: RUN_CODE, description: runCodeDescription(found.programFormat), runtime: found, tools: definitions, limits: programLimits });
  });
  /** The surface with the dynamic tools an agent sees now. */
  const surfaceOf = (visible) => withDynamic(surface, dynamic, visible);
  /** The program tool over what an agent sees now. */
  const runCodeFor = (visible) => programTool(boundDefinitions(surfaceOf(visible), visible));

  const pipeline = new ToolExecutionPipeline(ctx, {
    get(called, scope, toolSet) {
      if (called === RUN_CODE) return runCodeFor(tools.definitions(scope, toolSet));
      // A surface tool resolves, so the refusal below can say where to call it from; anything else is unknown.
      const from = registeredName(surface, called) ?? (dynamic.length ? registeredName(surfaceOf(tools.definitions(scope, toolSet)), called) : undefined);
      return from === undefined ? undefined : tools.executable(from, scope, toolSet);
    },
    reject(called, nested) {
      return !nested && called !== RUN_CODE ? new ToolNotFoundError(called, directCallText(called)) : undefined;
    },
  });
  const order = (section) => ctx.systemPrompt.getSectionOrder(section);
  return {
    sections: [
      { name: "tools:ptc-only", order: order("PTC_ONLY"), text: PTC_ONLY_INSTRUCTION, interpolate: false },
      {
        name: "tools:sdk",
        order: order("TOOLS_SDK"),
        interpolate: false,
        text: (visible) =>
          renderToolsSdk(
            boundDefinitions(surfaceOf(visible), visible).map((definition) => ({ ...projectToolSchema(definition, false), output: definition.output.schema })),
            runtime().programFormat,
          ),
      },
    ],
    describe(visible) {
      return { schemas: [{ ...projectToolSchema(runCodeFor(visible), false), name: RUN_CODE }], knownNames: [RUN_CODE] };
    },
    execute(input) {
      return executeToolBatch(limited ? withParallelLimit(input, maxParallel) : input, pipeline, () => maxParallel);
    },
  };
}
