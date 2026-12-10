// Test tools standing in for tools the engine's families do not have but the guidance speaks of: Unsloth Studio's
// `web_search`, `update_memory`, `search_knowledge_base`, and `search_conversation`. Each returns "ok". Mounted in
// the agent's preset by the fixture family `namedTools` (below), which the tests of this folder name in `families`;
// an agent offers the ones its `tools` list. Also a fixture feature providing the `littlewhaleAttachments` service
// with fixed document names. Not a test file itself.
import { importDsh } from "../../../runtime/dsh.mjs";

export const name = "littlewhale-named-tools-fixture";
export const inject = ["tools"];

/** The tools the fixture family registers. */
export const NAMED_TOOLS = ["web_search", "update_memory", "search_knowledge_base", "search_conversation"];

/** The fixture family. */
export const namedTools = {
  id: "named-tools-fixture",
  title: "Named tools fixture",
  tools: NAMED_TOOLS.map((id) => ({ id, classes: [] })),
  compile: ({ tools }) => ({ preset: [{ id: "littlewhale-named-tools-fixture", name: import.meta.url, config: { tools } }], surface: Object.fromEntries(tools.map((id) => [id, { from: id }])) }),
};

/** The attachments plugin's URL. */
const ATTACHMENTS = new URL("./attachments-fixture.mjs", import.meta.url).href;

/**
 * A fixture feature whose root plugin provides `littlewhaleAttachments`, listing `names` for every session.
 * @param {string[]} names
 */
export const attachmentsFeature = (names) => ({
  id: "attachments-fixture",
  title: "Attachments fixture",
  summary: "Lists fixed document names.",
  options: [],
  behaviors: [],
  compile: () => ({ root: [{ id: "littlewhale-attachments-fixture", name: ATTACHMENTS, config: { names } }] }),
});

/**
 * @param {import("@deepseek-ai/cordis").Context} ctx
 * @param {{ tools: string[] }} config  the tools the agent offers
 */
export async function apply(ctx, config) {
  const { defineTool } = await importDsh("core/tools/lib/index.js");
  for (const id of config.tools) {
    ctx.tools.register(
      defineTool({
        name: id,
        description: `The ${id} test tool.`,
        parameters: { query: { type: "string", description: "A query." } },
        output: { schema: { type: "string" }, render: (_args, value) => [{ type: "text", text: value }] },
        async execute() {
          return "ok";
        },
      }),
    );
  }
}
