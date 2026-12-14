// The tool-aliases feature's Cordis plugin, in the preset of each agent with aliases. It registers each alias with its
// own name, description and parameters; a call of one runs the target through the agent's own tool executor, as if
// the model had called the target with the mapped arguments, so the target's approvals, policies and guards apply to
// it; an answer that allowed the alias's call covers the target's call when it asks the same (the approval-flow
// feature's `passOn`). The target's content is the alias's result, and the target's failure the alias's error.
// Around the agent's requests it sets the request field that leaves the replaced targets out (feature.mjs's
// transform). State: each running call's content, by call id, until its result is made.
import { importDsh } from "../../runtime/dsh.mjs";
import { presetOf } from "../provider-connections/agent-models.mjs";
import { mapArguments } from "../../definition/arguments.mjs";
import { FIELD } from "./rules.mjs";

/** Cordis plugin name. */
export const name = "littlewhale-tool-aliases";

/** The tool registry and executor, the bridge (request fields and notices), the presets and agents (which agent asks). */
export const inject = ["tools", "littlewhale", "agentPresets", "agents"];

/** The suffix of the target call's id, after the alias call's own. */
export const TARGET_CALL_SUFFIX = ":alias";

/** The text of content blocks, joined by newlines: the alias's value. */
const textOf = (content) => content.filter((block) => block?.type === "text").map((block) => block.text).join("\n");

/**
 * @param {import("@deepseek-ai/cordis").Context} ctx
 * @param {{ preset: string, aliases: import("./rules.mjs").Alias[], hide: string[] }} config
 */
export async function apply(ctx, config) {
  const { HarnessError } = await importDsh("llm/llm/lib/index.js");
  /** The target's content of each call in flight, by the alias call's id. */
  const contents = new Map();
  /** Aliases the runtime refused to register, told to the user at the agent's first model request. */
  const untold = [];

  for (const alias of config.aliases) {
    const definition = {
      name: alias.name,
      description: alias.description,
      parameters: alias.parameters,
      output: { schema: { type: "string" }, render: (_args, value) => [{ type: "text", text: value }] },
      projectContent: (exec) => {
        const content = contents.get(String(exec.callId));
        contents.delete(String(exec.callId));
        return content;
      },
      async execute(args, exec) {
        const id = `${String(exec.callId)}${TARGET_CALL_SUFFIX}`;
        // The alias's call was judged as this call: an answer that allowed it lets this call through when it asks the same.
        ctx.get("littlewhaleApprovals")?.passOn(exec.callId, id);
        const batch = await ctx.tools.execute({
          calls: [{ type: "tool-call", id, name: alias.calls, arguments: JSON.stringify(mapArguments(alias.arguments, args)) }],
          signal: exec.signal,
          ...(exec.agent ? { agent: exec.agent } : {}),
          ...(exec.toolSet !== undefined ? { toolSet: exec.toolSet } : {}),
        });
        for (const context of batch.additionalContexts ?? []) exec.deferContext(context);
        const result = batch.results[0]?.result;
        if (!result) throw new HarnessError(`The tool ${alias.calls} gave no result.`, "NO_RESULT");
        if (result.isError) throw new HarnessError(result.error?.message ?? textOf(result.content), result.error?.info?.code ?? result.error?.code ?? "TOOL_FAILED");
        if (batch.concluded) exec.concludeTurn();
        contents.set(String(exec.callId), result.content);
        return textOf(result.content);
      },
    };
    try {
      ctx.tools.register(definition);
    } catch (error) {
      untold.push(`The tool alias ${alias.name} is not offered: the runtime refused its declaration: ${error?.message ?? error}`);
    }
  }

  ctx.on("agent/request", (payload, next) => {
    for (const text of untold.splice(0)) ctx.littlewhale.emit("notice", { level: "warn", feature: "tool-aliases", text });
    return next();
  });

  if (!config.hide.length) return;
  ctx.on("llm/stream", (options, next) => {
    if (options?.purpose !== undefined || options?.sessionId === undefined) return next();
    const agent = ctx.agents.get(options.sessionId);
    if (agent && presetOf(ctx, agent) === config.preset) ctx.littlewhale.request(String(options.sessionId), { [FIELD]: { hide: config.hide } });
    return next();
  });
}
