// The office family's Cordis plugin, mounted in the agent's preset next to DeepSeek Harness's `tool-office`. That
// plugin registers its three tools behind an activation condition that admits them only after the agent loads an
// Office skill, which an agent of a Little Whale harness has no reason to do. This plugin registers each of them
// again, unchanged but under a name of its own (`lw_office_render`, ...) and without the condition, and the
// family's tool surface shows them to the model under their library ids.

/** Cordis plugin name. */
export const name = "littlewhale-office-tools";

/** The tool registry the definitions are read from and registered in. */
export const inject = ["tools"];

/** The tools `tool-office` registers. */
export const OFFICE_TOOLS = ["office_render", "office_convert", "office_recalculate"];

/**
 * The name this plugin registers a tool of `tool-office` under.
 * @param {string} tool
 * @returns {string}
 */
export function ownName(tool) {
  return `lw_${tool}`;
}

/**
 * @param {import("@deepseek-ai/cordis").Context} ctx
 * @param {{ tools: string[], scopeModule: string }} config  the tools to register, and the file URL of DeepSeek
 *   Harness's `dsh-scope`, whose `scopeOf` names the preset's scope, where `tool-office` registered its tools
 */
export async function apply(ctx, config) {
  const { scopeOf } = await import(config.scopeModule);
  const scope = scopeOf(ctx);
  const adopted = new Set();
  const adopt = () => {
    for (const tool of config.tools) {
      if (adopted.has(tool)) continue;
      const definition = ctx.tools.get(tool, scope);
      if (!definition) continue;
      adopted.add(tool);
      ctx.tools.register({ ...definition, name: ownName(tool) });
    }
  };
  adopt();
  // `tool-office` may start after this plugin; its registration changes the registry.
  ctx.on("tools/change", adopt);
}
