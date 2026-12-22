// The tool executor of one agent preset: DeepSeek Harness's native executor (tool-executor-native), with lookup
// narrowed to the preset's tool surface (runtime/surface.mjs). The model sees only the tools its agent was given,
// under their library ids; a call to anything else gets the pipeline's own unknown-tool error. Mounted in each
// preset, so it overrides the root's native executor for that preset's agents. Features set two things beside the
// surface: `maxParallel`, the agent's limit on calls running at once (tool-call-parallelism), and `presentation:
// "ptc"`, which hands the agent's tools to a program executor (tool-presentation; tools/code/executor.mjs) that
// offers only `run_code` and binds the same surface inside programs, with `ptcLimits` over its nested calls. A
// feature may also set `dynamic` (surface.mjs `withDynamic`): tools registered while the node runs under one of its
// prefixes, such as an MCP server's, are offered under their own names, in both presentations. In both, the tools are
// decided again for a request that follows a compaction (late-tools.mjs).
import { importDsh } from "./dsh.mjs";
import { withLateTools } from "./late-tools.mjs";
import { offered, registeredName, withDynamic, withParallelLimit } from "./surface.mjs";

/** Cordis plugin name. */
export const name = "littlewhale-tool-surface";

/** Tool registration and scoped dispatch; the system prompt, for the program executor's sections; the tools decided again after a compaction. */
export const inject = ["tools", "systemPrompt", "littlewhaleLateTools"];

/** Tool calls run at once in one batch when no feature sets a limit, as DeepSeek Harness's native executor runs them. */
export const MAX_PARALLEL = 10;

/**
 * @param {import("@deepseek-ai/cordis").Context} ctx
 * @param {{ tools: Record<string, { from: string }>, maxParallel?: number, presentation?: "native" | "ptc", ptcLimits?: { maxSubCallsPerMinute?: number }, dynamic?: import("./surface.mjs").Dynamic }} config
 */
export async function apply(ctx, config) {
  const surface = config.tools ?? {};
  const dynamic = config.dynamic ?? [];
  const limit = Number.isInteger(config.maxParallel) && config.maxParallel >= 1 ? config.maxParallel : undefined;
  if (config.presentation === "ptc") {
    const { createPtcExecutor } = await import("../tools/code/executor.mjs");
    ctx.tools.setExecutor(withLateTools(ctx, await createPtcExecutor(ctx, { surface, dynamic, maxParallel: limit ?? MAX_PARALLEL, limited: limit !== undefined, limits: config.ptcLimits })));
    return;
  }
  const [{ projectToolSchema }, { ToolExecutionPipeline, executeToolBatch }] = await Promise.all([
    importDsh("core/tools/lib/index.js"),
    importDsh("core/tools/lib/pipeline.js"),
  ]);
  const tools = ctx.tools;
  const pipeline = new ToolExecutionPipeline(ctx, {
    get(called, scope, toolSet) {
      const from = registeredName(surface, called) ?? (dynamic.length ? registeredName(withDynamic(surface, dynamic, tools.definitions(scope, toolSet)), called) : undefined);
      return from === undefined ? undefined : tools.executable(from, scope, toolSet);
    },
  });
  ctx.tools.setExecutor(withLateTools(ctx, {
    describe(visible) {
      const current = withDynamic(surface, dynamic, visible);
      const list = offered(current, visible);
      return {
        schemas: list.map(({ id, tool }) => {
          const schema = { ...projectToolSchema(tool, false), name: id };
          const label = current[id].label;
          return label ? { ...schema, description: `${label}${schema.description ?? ""}` } : schema;
        }),
        knownNames: list.map(({ id }) => id),
      };
    },
    execute(input) {
      return executeToolBatch(withParallelLimit(input, limit), pipeline, () => limit ?? MAX_PARALLEL);
    },
  }));
}
