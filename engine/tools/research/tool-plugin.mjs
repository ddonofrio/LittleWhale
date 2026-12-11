// The research family's tool plugin, mounted in an agent's preset: it registers `deep_research` with Unsloth Studio's
// description and parameter, and its tip in the system prompt. A call hands the question to the root plugin's
// `littlewhaleResearch` service, which starts the run once the agent's turn has ended, and returns Studio's fixed
// text, which asks the model for one short sentence and no answer of its own.
import { importDsh } from "../../runtime/dsh.mjs";
import { ALREADY_RUNNING_TEXT, EMPTY_QUESTION_TEXT, QUESTION_DESCRIPTION, STARTED_TEXT, TIP_TEXT, TOOL_DESCRIPTION } from "../../features/deep-research-mode/prompts.mjs";

/** Cordis plugin name. */
export const name = "littlewhale-research-tool";

/** The tool registry, the system prompt, and the research service. */
export const inject = ["tools", "systemPrompt", "littlewhaleResearch"];

/** The longest question a run takes (Studio's handoff: 2,000 characters). */
export const MAX_QUESTION_CHARS = 2000;

/**
 * @param {import("@deepseek-ai/cordis").Context} ctx
 * @param {{ preset: string }} _config
 */
export async function apply(ctx, _config) {
  const { HarnessError } = await importDsh("llm/llm/lib/index.js");
  ctx.tools.register({
    name: "deep_research",
    description: TOOL_DESCRIPTION,
    parameters: { type: "object", properties: { question: { type: "string", description: QUESTION_DESCRIPTION } }, required: ["question"] },
    output: { schema: { type: "string" }, render: (_args, value) => [{ type: "text", text: value }] },
    isConcurrencySafe: () => false,
    async execute(args, exec) {
      const question = String(args.question ?? "").trim().slice(0, MAX_QUESTION_CHARS);
      // Studio's text is `Error: …`; DeepSeek Harness adds the `Error: ` of a failed call itself.
      if (!question) throw new HarnessError(EMPTY_QUESTION_TEXT.replace(/^Error: /, ""), "INVALID_ARGS");
      if (!exec.agent) throw new HarnessError("deep_research runs only inside an agent's turn.", "NO_AGENT");
      const outcome = ctx.littlewhaleResearch.start(exec.agent, question);
      if (outcome === "busy") throw new HarnessError(ALREADY_RUNNING_TEXT, "RESEARCH_RUNNING");
      return STARTED_TEXT;
    },
  });
  ctx.systemPrompt.section({
    name: "tool:deep_research",
    order: ctx.systemPrompt.getSectionOrder("TOOL_WEB_SEARCH") + 2,
    interpolate: false,
    text: ({ scope, toolSet } = {}) => (ctx.tools.get("deep_research", scope, toolSet) === undefined ? "" : TIP_TEXT),
  });
}
