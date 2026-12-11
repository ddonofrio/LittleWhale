// The unreal family's Cordis plugin, mounted in the preset of each agent given an Unreal toolset and an Unreal MCP
// server. Around each call of the agent's `mcp__<server>__call_tool` (tools/execute) it runs Studio's adapter
// (adapter.mjs): the call as the model made it when nothing needs changing, otherwise the server's tool run directly
// with the split name or the filled arguments, and the real names appended to an unknown name's error. It reads the
// toolsets' schemas with the server's own `describe_toolset` and `list_toolsets`. It puts Studio's guide in the agent's
// system prompt while a `call_tool` is registered. It starts no server: the mcp feature's plugin does. The schema
// cache is the closure's, one per server.
import { importDsh } from "../../runtime/dsh.mjs";
import { CALL_TOOL, callTool, schemaCache } from "./adapter.mjs";
import { prefixOf } from "../../features/mcp/rules.mjs";
import { callToolOf, errorText, guideText } from "./rules.mjs";

/** Cordis plugin name. */
export const name = "littlewhale-unreal";

/** The tool registry, and the system prompt for the guide. */
export const inject = ["tools", "systemPrompt"];

/** Where the guide sits in the system prompt: right after the MCP servers' section. */
const GUIDE_SECTION = "littlewhale:unreal-guide";

/** The text of a tool result's text blocks, as DeepSeek Harness's MCP client joins them. */
const textOf = (content) => (content ?? []).filter((block) => block?.type === "text").map((block) => block.text).join("\n");

/**
 * @param {import("@deepseek-ai/cordis").Context} ctx
 * @param {{ servers: string[], toolsets: string[] }} config
 */
export async function apply(ctx, config) {
  const { scopeOf } = await importDsh("core/scope/lib/index.js");
  const scope = scopeOf(ctx);
  const caches = new Map(config.servers.map((server) => [server, schemaCache()]));
  const callTools = config.servers.map(callToolOf);

  ctx.systemPrompt.section({
    name: GUIDE_SECTION,
    order: ctx.systemPrompt.getSectionOrder("MCP_SERVERS") + 1,
    interpolate: false,
    text: ({ scope: viewer, toolSet } = {}) => guideText(callTools.filter((tool) => ctx.tools.get(tool, viewer ?? scope, toolSet) !== undefined)),
  });

  ctx.on("tools/execute", async (exec, next) => {
    const server = config.servers.find((item) => exec.name === callToolOf(item));
    if (!server) return next();

    /** Run one of the server's tools directly, as the dispatch would, and give its result. */
    const direct = async (raw, args) => {
      const toolName = `${prefixOf(server)}${raw}`;
      const definition = ctx.tools.executable(toolName, exec.agent ?? scope, exec.toolSet) ?? ctx.tools.get(toolName, exec.agent ?? scope);
      if (!definition) {
        const message = `MCP tool '${toolName}' is not available`;
        return { isError: true, error: { message }, content: [{ type: "text", text: errorText(message) }] };
      }
      try {
        const value = await definition.execute(args, Object.create(exec, { arguments: { value: args, enumerable: true } }));
        return { isError: false, value, content: definition.output.render(args, value) };
      } catch (error) {
        if (exec.signal?.aborted) throw error;
        const message = error?.message ?? String(error);
        const info = typeof error?.code === "string" ? { name: error.name, code: error.code } : undefined;
        return { isError: true, error: { message, ...(info ? { info } : {}) }, content: [{ type: "text", text: errorText(message) }] };
      }
    };

    const invoke = async (args) => {
      const result = args === exec.arguments ? await next() : await direct(CALL_TOOL, args);
      return { result, text: textOf(result.content) };
    };
    // Studio's adapter reads the raw text of the server's other tools, an error's included.
    const describe = async (raw, args) => textOf((await direct(raw, args)).content);
    const { outcome, hint } = await callTool({ args: exec.arguments, invoke, describe, cache: caches.get(server) });
    const result = outcome.result;
    if (!hint) return result;
    if (result.isError) {
      const message = `${result.error?.message ?? outcome.text.replace(/^Error: /, "")}${hint}`;
      return { isError: true, error: { ...result.error, message }, content: [{ type: "text", text: errorText(message) }] };
    }
    // A success whose text reads as an error: the hint joins its content.
    return { isError: false, value: { ...result.value, content: [...(result.value?.content ?? []), { type: "text", text: hint.slice(1) }] } };
  });
}
