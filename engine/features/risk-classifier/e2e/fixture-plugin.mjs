// A test tool family's plugin: tools named as an MCP server's would be, which answer what they were called.
import { importDsh } from "../../../runtime/dsh.mjs";

export const name = "littlewhale-mcp-names-fixture";
export const inject = ["tools"];

/** The tools' names: `mcp__<server>__<tool>`. */
export const NAMES = ["mcp__db__drop_table", "mcp__db__list_tables", "mcp__x__frobnicate"];

/** @param {import("@deepseek-ai/cordis").Context} ctx */
export async function apply(ctx) {
  const { defineTool } = await importDsh("core/tools/lib/index.js");
  for (const name of NAMES) {
    ctx.tools.register(
      defineTool({
        name,
        description: "Answer the tool's name.",
        parameters: {},
        output: { schema: { type: "string" }, render: (_args, value) => [{ type: "text", text: value }] },
        execute: () => name,
      }),
    );
  }
}
