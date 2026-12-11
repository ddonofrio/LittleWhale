// A test tool standing in for a tool whose result the context window squeezed to nothing: `echo_text` returns its
// `text` argument as its result, an empty one included. Mounted in the agent's preset by the fixture family of
// notes.e2e.mjs.
import { importDsh } from "../../../runtime/dsh.mjs";

export const name = "littlewhale-echo-text-fixture";
export const inject = ["tools"];

/** @param {import("@deepseek-ai/cordis").Context} ctx */
export async function apply(ctx) {
  const { defineTool } = await importDsh("core/tools/lib/index.js");
  ctx.tools.register(
    defineTool({
      name: "echo_text",
      description: "Return the given text.",
      parameters: { text: { type: "string", required: true, description: "The text to return." } },
      output: { schema: { type: "string" }, render: (_args, value) => [{ type: "text", text: value }] },
      async execute(args) {
        return String(args?.text ?? "");
      },
    }),
  );
}
