// The environment-context feature's Cordis plugin, mounted in each agent's preset. Under `runtime-context` it
// registers runtime contexts with DeepSeek Harness's prompt registry, which the agent loop sends as one message
// after the history whenever their text changes (beside the working directory the loop always sends); they are
// `required` so the baseline's suppression of optional runtime context leaves them. Under `system-env` it registers
// Kilo Code's `<env>` block as a system-prompt section. Reference folders are a section of their own. With
// per-message details, it closes each user message the step enters with Kilo Code's `<environment_details>`,
// before the message is logged. The texts are texts.mjs.
import { existsSync } from "node:fs";
import { join } from "node:path";
import { importDsh } from "../../runtime/dsh.mjs";
import { createClock } from "../date-time/clock.mjs";
import { registerSection } from "../system-prompt-assembly/sections.mjs";
import { environmentDetails, kiloEnvironmentText, referencesText, runtimeContexts } from "./texts.mjs";

/** Cordis plugin name. */
export const name = "littlewhale-environment-context";

/** DeepSeek Harness's prompt registry. */
export const inject = ["systemPrompt"];

/** The source kind of a message a person sent, which per-message details close. */
const USER_SOURCE = "user";

/**
 * @param {import("@deepseek-ai/cordis").Context} ctx  the agent preset's context
 * @param {{ block: string, details: boolean, references: object[], style: string, folder: string, approvals: boolean, platform: string,
 *   providers: Record<string, string>, clockFile?: string }} config
 */
export async function apply(ctx, config) {
  if (config.block === "runtime-context") {
    for (const context of runtimeContexts(config)) ctx.systemPrompt.context({ ...context, required: true, interpolate: false });
  } else if (config.block === "system-env") {
    const git = existsSync(join(config.folder, ".git"));
    registerSection(ctx, "environment", (context) => {
      const route = context.modelSelection ?? context.agent?.model?.current?.() ?? {};
      return kiloEnvironmentText({ model: route.model ?? "", providerId: config.providers?.[route.provider] ?? route.provider ?? "", folder: config.folder, git, platform: config.platform });
    });
  }
  const references = referencesText(config.references ?? [], config.style);
  if (references) registerSection(ctx, "references", references);

  if (!config.details) return;
  const [{ createUserMessage }] = await Promise.all([importDsh("llm/llm/lib/index.js")]);
  const clock = createClock(config.clockFile);
  ctx.on("agent/pre-step", async (payload, next) => {
    const decision = await next();
    if (decision.kind === "reject") return decision;
    const details = environmentDetails({ now: clock.now(), directory: config.folder, root: config.folder });
    const messages = decision.messages.map((message) =>
      message.source?.kind === USER_SOURCE ? createUserMessage({ content: [...message.content, { type: "text", text: details }], source: message.source }) : message,
    );
    return { ...decision, messages };
  });
}
