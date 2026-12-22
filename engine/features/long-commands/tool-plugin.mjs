// The tool `job_background`, mounted in the preset of each agent with a shell by the long-commands feature: it sends a
// running command to the background. Its description and parameters are its files in the prompt and tool libraries;
// what a call does is the root plugin's (`littlewhaleLongCommands`).
import { readFileSync } from "node:fs";
import { importDsh } from "../../runtime/dsh.mjs";
import { descriptionOf, parametersOf } from "../../tools/agents/texts.mjs";
import { BACKGROUND_TOOL } from "./rules.mjs";

/** Cordis plugin name. */
export const name = "littlewhale-job-background";

/** The tool registry, and the service the tool acts through. */
export const inject = ["tools", "littlewhaleLongCommands"];

/** The repository's root, which holds prompts/ and tools/. */
const ROOT = new URL("../../../", import.meta.url);

/** @param {import("@deepseek-ai/cordis").Context} ctx */
export async function apply(ctx) {
  const [{ defineTool }, { HarnessError }] = await Promise.all([importDsh("core/tools/lib/index.js"), importDsh("llm/llm/lib/index.js")]);
  const { parameters } = JSON.parse(readFileSync(new URL("tools/littlewhale/shell/job-background.json", ROOT), "utf8"));
  ctx.tools.register(
    defineTool({
      name: BACKGROUND_TOOL,
      description: descriptionOf(readFileSync(new URL("prompts/littlewhale/tools/job-background.md", ROOT), "utf8")),
      parameters: parametersOf(parameters),
      output: { schema: { type: "string" }, render: (_args, value) => [{ type: "text", text: value }] },
      async execute(args, exec) {
        if (!exec.agent) throw new HarnessError(`${BACKGROUND_TOOL} needs a calling agent.`, "NO_AGENT");
        const { ok, text } = ctx.littlewhaleLongCommands.toBackground(exec.agent, args.job_id);
        if (!ok) throw new HarnessError(text, "NOT_IN_BACKGROUND");
        return text;
      },
    }),
  );
}
