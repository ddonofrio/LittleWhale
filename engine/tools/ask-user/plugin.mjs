// The ask-user family's Cordis plugin, mounted in an agent's preset: it registers `ask_user_question` with DeepSeek
// Harness's own description and parameters (its `tool-ask-user` legacy mode) and asks through DeepSeek Harness's
// `userQuestions` service, which refuses a subagent (DELEGATED_CALLER) and reaches the client over the SDK. Around
// the call it applies the user-questions feature's options (features/user-questions/rules.mjs): the answer comes
// back in Kilo Code's words, a dismissal is a result the model reads and may end the turn, and past the time-out
// the question is withdrawn and the model told so.
import { importDsh } from "../../runtime/dsh.mjs";
import { answerText, DISMISSED_TEXT, NO_ANSWERER_TEXT, timeoutText } from "../../features/user-questions/rules.mjs";

/** Cordis plugin name. */
export const name = "littlewhale-ask-user";

/** The tool registry and DeepSeek Harness's user-questions service. */
export const inject = ["tools", "userQuestions"];

/**
 * The tool's description. From DeepSeek Harness, packages/interaction/tool-ask-user/src/index.ts (`description`)
 * and src/timed.ts (`skippedAnswerGuidance`), MIT.
 */
export const DESCRIPTION = "Ask the user a concise question when you need confirmation, a choice, or missing information before proceeding. "
  + "An answer item with empty selected and no custom means the user skipped that question: continue without it, do not ask it again, and do not treat the skip as permission.";

/** The tool's parameters. From DeepSeek Harness, packages/interaction/tool-ask-user/src/index.ts, MIT. */
export const PARAMETERS = {
  questions: {
    type: "array",
    required: true,
    description: "Questions to ask the user before continuing.",
    items: {
      type: "object",
      additionalProperties: true,
      properties: {
        id: { type: "string", required: true, description: "Stable id for this question; echoed in the answer." },
        question: { type: "string", required: true, description: "The specific question to ask the user." },
        header: { type: "string", description: 'Optional short heading for the question, such as "Confirm" or "Choose Mode".' },
        options: {
          type: "array",
          description: 'Optional choices to show the user. If you recommend one, put it first and append "(Recommended)" to that label.',
          items: {
            type: "object",
            additionalProperties: true,
            properties: {
              label: { type: "string", required: true, description: "Short user-facing option label." },
              description: { type: "string", description: "One sentence explaining the tradeoff or impact." },
            },
          },
        },
        multi_select: { type: "boolean", description: "Whether the user may select more than one option. Defaults to false." },
      },
    },
  },
};

/**
 * The questions as DeepSeek Harness's user-questions service takes them. From
 * packages/interaction/tool-ask-user/src/index.ts.
 * @param {{ id: string, question: string, header?: string, options?: object[], multi_select?: boolean }[]} questions
 * @returns {object[]}
 */
export function serviceQuestions(questions) {
  return questions.map((question) => ({
    id: question.id,
    question: question.question,
    ...(question.header !== undefined ? { header: question.header } : {}),
    ...(question.options !== undefined ? { options: question.options } : {}),
    ...(question.multi_select !== undefined ? { multiSelect: question.multi_select } : {}),
  }));
}

/**
 * @param {import("@deepseek-ai/cordis").Context} ctx
 * @param {{ timeoutSeconds: number | null, dismissEndsTurn: boolean }} config
 */
export async function apply(ctx, config) {
  const [{ defineTool }, { HarnessError }] = await Promise.all([importDsh("core/tools/lib/index.js"), importDsh("llm/llm/lib/index.js")]);

  ctx.tools.register(
    defineTool({
      name: "ask_user_question",
      description: DESCRIPTION,
      parameters: PARAMETERS,
      output: { schema: { type: "string" }, render: (_args, value) => [{ type: "text", text: value }] },
      async execute(args, exec) {
        const timer = config.timeoutSeconds ? AbortSignal.timeout(config.timeoutSeconds * 1000) : null;
        const signal = timer ? AbortSignal.any([exec.signal, timer]) : exec.signal;
        try {
          const result = await ctx.userQuestions.ask({ questions: serviceQuestions(args.questions), ...(exec.agent ? { agent: exec.agent } : {}), signal });
          return answerText(args.questions, result.answers);
        } catch (error) {
          if (error?.code === "ASK_CANCELLED") {
            if (config.dismissEndsTurn) exec.concludeTurn();
            return DISMISSED_TEXT;
          }
          if (timer?.aborted && !exec.signal.aborted) return timeoutText(config.timeoutSeconds);
          if (error?.code === "NO_PROVIDER") throw new HarnessError(NO_ANSWERER_TEXT, "NO_PROVIDER");
          throw error;
        }
      },
    }),
  );
}
