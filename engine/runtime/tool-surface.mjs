// The tool executor of one agent preset: DeepSeek Harness's native executor (tool-executor-native), with lookup
// narrowed to the preset's tool surface (runtime/surface.mjs). The model sees only the tools its agent was given,
// under their library ids; a call to anything else gets the pipeline's own unknown-tool error. Mounted in each
// preset, so it overrides the root's native executor for that preset's agents.
import { importDsh } from "./dsh.mjs";
import { offered, registeredName } from "./surface.mjs";

/** Cordis plugin name. */
export const name = "littlewhale-tool-surface";

/** Tool registration and scoped dispatch. */
export const inject = ["tools"];

/** Tool calls run at once in one batch, as DeepSeek Harness's native executor runs them. */
export const MAX_PARALLEL = 10;

/**
 * @param {import("@deepseek-ai/cordis").Context} ctx
 * @param {{ tools: Record<string, { from: string }> }} config
 */
export async function apply(ctx, config) {
  const surface = config.tools ?? {};
  const [{ projectToolSchema }, { ToolExecutionPipeline, executeToolBatch }] = await Promise.all([
    importDsh("core/tools/lib/index.js"),
    importDsh("core/tools/lib/pipeline.js"),
  ]);
  const tools = ctx.tools;
  const pipeline = new ToolExecutionPipeline(ctx, {
    get(called, scope, toolSet) {
      const from = registeredName(surface, called);
      return from === undefined ? undefined : tools.executable(from, scope, toolSet);
    },
  });
  ctx.tools.setExecutor({
    describe(visible) {
      const list = offered(surface, visible);
      return {
        schemas: list.map(({ id, tool }) => ({ ...projectToolSchema(tool, false), name: id })),
        knownNames: list.map(({ id }) => id),
      };
    },
    execute(input) {
      return executeToolBatch(input, pipeline, () => MAX_PARALLEL);
    },
  });
}
