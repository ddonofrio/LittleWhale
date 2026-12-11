// The planning family's Cordis plugin for `exit_plan_mode`, mounted in an agent's preset: an agent in plan mode
// presents its plan for the user's review. The tool checks the plan and the mode, saves the plan to the session's
// plan file, asks the review through DeepSeek Harness's user-questions service with the answers the plan-mode
// feature configures, and ends the turn; the answer decides what the next turn starts with (features/plan-mode/
// rules.mjs). The state, the plan file, and leaving plan mode are the plan-mode feature's `littlewhalePlanMode`
// service. The description and parameters are DeepSeek Harness's, read from the library.
import { readFileSync } from "node:fs";
import { importDsh } from "../../runtime/dsh.mjs";
import { APPROVED_TEXT, DISMISSED_TEXT, handoverText, HEADING_TEXT, hasHeading, IMPLEMENT_TEXT, NO_REVIEWER_TEXT, NOT_ACTIVE_TEXT, readReview, readyText, REFINE_TEXT, REFINING_TEXT, reviewQuestion } from "../../features/plan-mode/rules.mjs";
import { descriptionOf, parametersOf } from "../agents/texts.mjs";

/** Cordis plugin name. */
export const name = "littlewhale-exit-plan-mode";

/** The tool registry and the bridge, which carries the handover to the client. */
export const inject = ["tools", "littlewhale"];

/** The repository's root, which holds prompts/ and tools/. */
const ROOT = new URL("../../../", import.meta.url);

/** The event a client receives when the user chose to implement the plan in a new session. */
export const HANDOVER_EVENT = "plan-handover";

/**
 * exit_plan_mode's description and parameters, from its prompt file and its library file.
 * @returns {{ description: string, parameters: Record<string, object> }}
 */
export function exitPlanModeTool() {
  const description = descriptionOf(readFileSync(new URL("prompts/vendor/deepseek-harness/tools/exit-plan-mode.md", ROOT), "utf8"));
  const { parameters } = JSON.parse(readFileSync(new URL("tools/vendor/deepseek-harness/planning/exit-plan-mode.json", ROOT), "utf8"));
  return { description, parameters: parametersOf(parameters) };
}

/**
 * Approve the plan: save it, leave plan mode, end the turn, and start the next one with Kilo Code's request to
 * implement it.
 * @param {object} agent
 * @param {object} plans  the plan-mode feature's service
 * @param {{ concludeTurn: () => void }} exec
 * @param {string} plan
 * @returns {string}  the tool's result
 */
function implementHere(agent, plans, exec, plan) {
  plans.save(agent, plan);
  plans.leave(agent);
  exec.concludeTurn();
  plans.followup(agent, IMPLEMENT_TEXT);
  return APPROVED_TEXT;
}

/**
 * @param {import("@deepseek-ai/cordis").Context} ctx
 */
export async function apply(ctx) {
  const [{ defineTool }, { HarnessError }] = await Promise.all([importDsh("core/tools/lib/index.js"), importDsh("llm/llm/lib/index.js")]);
  const { description, parameters } = exitPlanModeTool();

  ctx.tools.register(
    defineTool({
      name: "exit_plan_mode",
      description,
      parameters,
      output: { schema: { type: "string" }, render: (_args, value) => [{ type: "text", text: value }] },
      async execute(args, exec) {
        const agent = exec.agent;
        const plans = ctx.get("littlewhalePlanMode");
        if (!agent || !plans) throw new HarnessError("exit_plan_mode needs plan mode, which this harness does not have.", "PLAN_MODE_UNAVAILABLE");
        if (!plans.active(agent)) throw new HarnessError(NOT_ACTIVE_TEXT, "PLAN_NOT_ACTIVE");
        if (!hasHeading(args?.plan)) throw new HarnessError(HEADING_TEXT, "INVALID_ARGUMENTS");
        const plan = args.plan.trim();
        const choices = plans.choices;
        // With no answers to offer, the plan is approved as presented.
        if (!choices.length) return implementHere(agent, plans, exec, plan);
        const questions = ctx.get("userQuestions");
        if (!questions) throw new HarnessError(NO_REVIEWER_TEXT, "NO_PROVIDER");
        const file = plans.save(agent, plan);
        let result;
        try {
          result = await questions.ask({ questions: [reviewQuestion(plan, choices)], agent, signal: exec.signal });
        } catch (error) {
          if (error?.code === "ASK_CANCELLED") {
            exec.concludeTurn();
            return DISMISSED_TEXT;
          }
          if (error?.code === "NO_PROVIDER") throw new HarnessError(NO_REVIEWER_TEXT, "NO_PROVIDER");
          throw error;
        }
        const review = readReview(result?.answers, choices);
        if (review.choice === "here") return implementHere(agent, plans, exec, plan);
        exec.concludeTurn();
        if (review.choice === "new-session") {
          const todos = ctx.get("littlewhaleTodos")?.of(String(agent.session.id)) ?? [];
          ctx.littlewhale.emit(HANDOVER_EVENT, { feature: "plan-mode", session: String(agent.session.id), file, text: handoverText(file, todos ?? []) });
          return readyText(file);
        }
        if (review.choice === "custom") plans.followup(agent, review.text, { user: true });
        else plans.followup(agent, REFINE_TEXT);
        return REFINING_TEXT;
      },
    }),
  );
}
