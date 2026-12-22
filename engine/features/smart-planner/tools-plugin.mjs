// The task tools of a supervised agent, mounted in its preset by the smart-planner feature: task_done,
// task_cancel_request, task_change_request, and leave_pending. Each tool's description and parameters are its files in
// the prompt and tool libraries, so the libraries show what the model reads; what a call does is the root plugin's
// (`littlewhaleSmartPlanner`). They never fail for a plan's sake: the answer always says what to do now.
import { readFileSync } from "node:fs";
import { importDsh } from "../../runtime/dsh.mjs";
import { descriptionOf, parametersOf } from "../../tools/agents/texts.mjs";

/** Cordis plugin name. */
export const name = "littlewhale-task-tools";

/** The tool registry, and the planner the tools act through. */
export const inject = ["tools", "littlewhaleSmartPlanner"];

/** The repository's root, which holds prompts/ and tools/. */
const ROOT = new URL("../../../", import.meta.url);

/** A tool's description and parameters, from its prompt file and its library file. */
export function taskTool(id) {
  const file = `${id.replaceAll("_", "-")}`;
  const description = descriptionOf(readFileSync(new URL(`prompts/littlewhale/tools/${file}.md`, ROOT), "utf8"));
  const { parameters } = JSON.parse(readFileSync(new URL(`tools/littlewhale/planning/${file}.json`, ROOT), "utf8"));
  return { description, parameters: parametersOf(parameters) };
}

/**
 * @param {import("@deepseek-ai/cordis").Context} ctx
 * @param {{ tools: string[] }} config
 */
export async function apply(ctx, { tools }) {
  const [{ defineTool }, { HarnessError }] = await Promise.all([importDsh("core/tools/lib/index.js"), importDsh("llm/llm/lib/index.js")]);
  for (const id of tools) {
    ctx.tools.register(
      defineTool({
        name: id,
        ...taskTool(id),
        output: { schema: { type: "string" }, render: (_args, value) => [{ type: "text", text: value }] },
        // One at a time: each may change which task is the current one.
        isConcurrencySafe: () => false,
        async execute(args, exec) {
          if (!exec.agent) throw new HarnessError(`${id} needs a calling agent.`, "NO_AGENT");
          return ctx.littlewhaleSmartPlanner.tools[id](exec.agent, args, exec.signal);
        },
      }),
    );
  }
}
