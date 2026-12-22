// The environment-context feature's Cordis plugin, mounted in each agent's preset. Under `runtime-context` it
// registers runtime contexts with DeepSeek Harness's prompt registry, which the agent loop sends as one message
// after the history whenever their text changes (beside the working directory the loop always sends); they are
// `required` so the baseline's suppression of optional runtime context leaves them. Their texts follow the agent as it
// is at that moment: the tools it is offered, its permission mode, what confines its commands, and whether it is a
// subagent. Under `system-env` it registers
// Kilo Code's `<env>` block as a system-prompt section. Reference folders are a section of their own. With
// per-message details, it closes each user message the step enters with Kilo Code's `<environment_details>`,
// before the message is logged. The texts are texts.mjs.
import { existsSync } from "node:fs";
import { join } from "node:path";
import { importDsh } from "../../runtime/dsh.mjs";
import { createClock } from "../date-time/clock.mjs";
import { registerSection } from "../system-prompt-assembly/sections.mjs";
import { approverOf } from "./approvals.mjs";
import { environmentDetails, kiloEnvironmentText, referencesText, runtimeContexts } from "./texts.mjs";

/** Cordis plugin name. */
export const name = "littlewhale-environment-context";

/** DeepSeek Harness's prompt registry, and its tools, to know which an agent has. */
export const inject = ["systemPrompt", "tools"];

/** The source kind of a message a person sent, which per-message details close. */
const USER_SOURCE = "user";

/**
 * @param {import("@deepseek-ai/cordis").Context} ctx  the agent preset's context
 * @param {{ block: string, details: boolean, references: object[], style: string, folder: string, approvals: boolean, platform: string,
 *   asks: Record<string, "no" | "unisolated" | "yes">, flow: object, shells: string[], browser: boolean, network: string, hosts: string[],
 *   launches: { preset: string, network: string, hosts: string[] }[],
 *   providers: Record<string, string>, clockFile?: string }} config  asks: whether calls can ask for an approval, by
 *   permission mode; flow: the approval-flow feature's options; shells: the agent's tools that run commands;
 *   browser: it is given browser_navigate; network, hosts: network-egress's `shellNetwork` and `allowedHosts`;
 *   launches: the agents it may launch that have a shell, each with its preset, network, and hosts
 */
export async function apply(ctx, config) {
  if (config.block === "runtime-context") {
    const contextsFor = ({ agent } = {}) => {
      // The agent's tools as they are registered now: a context is also asked for outside a step, with no tool set.
      const has = (tool) => Boolean(agent && ctx.tools.get(tool, agent));
      // Looked up when needed, not injected: the plugin runs whether or not these features are mounted.
      const sandbox = ctx.get("littlewhaleSandbox");
      const plan = agent ? sandbox?.planOf({ agent }) : null;
      // An agent that is not offered the launch, as at the harness's delegation depth, reads nothing of others' commands.
      const launched = !has("subagent")
        ? []
        : config.launches.flatMap(({ preset, network, hosts }) => {
            const theirs = sandbox?.planOfPreset(preset);
            return theirs?.isolated ? [{ backend: theirs.record.backend, network, hosts }] : [];
          });
      const mode = (agent && ctx.get("littlewhalePermissionModes")?.modeOf(agent)) ?? "rules";
      return runtimeContexts({
        style: config.style,
        folder: config.folder,
        approvals: config.approvals || config.flow.approvalsDecidedBy === "agents",
        approver: approverOf({ asks: config.asks[mode], isolated: plan?.isolated === true, answered: config.approvals, subagent: Boolean(agent?.session?.header?.parentSession), flow: config.flow }),
        commands: { shell: config.shells.some(has), browser: config.browser && has("browser_navigate"), backend: plan?.isolated ? plan.record.backend : null, network: config.network, hosts: config.hosts, launched },
      });
    };
    for (const { name: context, order } of contextsFor()) {
      ctx.systemPrompt.context({ name: context, order, required: true, interpolate: false, text: (assembly) => contextsFor(assembly).find((item) => item.name === context).text });
    }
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
