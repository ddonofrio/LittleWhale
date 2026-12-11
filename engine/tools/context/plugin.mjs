// The context family's Cordis plugin, mounted in an agent's preset. It registers Kilo Code's `get_context_info`,
// which reports the agent's context use from the token-budget feature (`littlewhaleTokenBudget`), and `compact`,
// which schedules one compaction for when the turn ends through the compaction-triggers feature
// (`littlewhaleCompactionTriggers`). Both services are looked up when called, so the tools run, with less to say,
// when those features are not mounted.
import { importDsh } from "../../runtime/dsh.mjs";
import { usageTokens } from "../../features/token-budget/estimate.mjs";
import { ALREADY_SCHEDULED_TEXT, COMPACT_DESCRIPTION, CONTEXT_INFO_DESCRIPTION, SCHEDULED_TEXT, UNAVAILABLE_TEXT } from "./texts.mjs";

/** Cordis plugin name. */
export const name = "littlewhale-context";

/** The tool registry and the model runtime. */
export const inject = ["tools", "llm"];

/**
 * @param {import("@deepseek-ai/cordis").Context} ctx
 * @param {{ tools: string[] }} config
 */
export async function apply(ctx, config) {
  const [{ defineTool }, { HarnessError }] = await Promise.all([importDsh("core/tools/lib/index.js"), importDsh("llm/llm/lib/index.js")]);
  const text = { schema: { type: "string" }, render: (_args, value) => [{ type: "text", text: value }] };

  if (config.tools.includes("get_context_info")) {
    ctx.tools.register(
      defineTool({
        name: "get_context_info",
        description: CONTEXT_INFO_DESCRIPTION,
        parameters: {},
        output: text,
        async execute(_args, exec) {
          const agent = exec.agent;
          const session = agent.session;
          const budget = ctx.get("littlewhaleTokenBudget");
          const route = agent.model?.current?.() ?? session.requestHeader()?.config ?? null;
          let limit = null;
          if (budget) limit = (await budget.limits(agent, undefined, exec.signal)).window;
          else if (route) limit = (await ctx.llm.resolveModelInfo(route.provider, route.model, exec.signal).catch(() => ({})))?.context?.contextWindow ?? null;
          const last = budget?.log.events(session).findLast((event) => event.type === "assistant/message" && event.data?.usage)?.data.usage ?? null;
          const contextTokens = usageTokens(last) ?? 0;
          const messages = session.deriveMessages();
          const info = {
            time: new Date().toISOString(),
            sessionID: String(session.id),
            agent: budget?.agentName(agent) ?? String(agent.id),
            model: route ? `${route.provider}/${route.model}` : null,
            messages: messages.length,
            parts: messages.reduce((total, message) => total + (Array.isArray(message.content) ? message.content.length : 1), 0),
            tokens: last,
            contextTokens,
            contextLimit: limit ?? null,
            contextRemaining: limit === null || limit === undefined ? null : Math.max(0, limit - contextTokens),
          };
          return JSON.stringify(info, null, 2);
        },
      }),
    );
  }

  if (config.tools.includes("compact")) {
    ctx.tools.register(
      defineTool({
        name: "compact",
        description: COMPACT_DESCRIPTION,
        parameters: {},
        output: text,
        async execute(_args, exec) {
          const triggers = ctx.get("littlewhaleCompactionTriggers");
          if (!triggers) throw new HarnessError(UNAVAILABLE_TEXT, "COMPACTION_UNAVAILABLE");
          const agent = exec.agent;
          // Scheduling is synchronous, so a second call of the same step finds the first one's.
          if (triggers.scheduled(agent)) return ALREADY_SCHEDULED_TEXT;
          triggers.compactWhenIdle(agent).catch((error) => process.stderr.write(`littlewhale-context: a scheduled compaction failed: ${error?.message ?? error}\n`));
          return SCHEDULED_TEXT;
        },
      }),
    );
  }
}
