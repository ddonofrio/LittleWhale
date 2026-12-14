// The output-sanitizer feature's Cordis plugin, at the root, so it sees every agent. Around each request of an agent
// that has rules (`llm/stream`, not a request made for another purpose, such as a summary) it passes the answer's
// chunks through the stream stage (stream.mjs), so the runtime reads, logs, and runs what the rules made of the
// answer. Each application is recorded in the agent's session as `plugin:littlewhale/output-sanitizer`, before the
// answer is logged, with the turn and step it happened in.
import { importDsh } from "../../runtime/dsh.mjs";
import { agentOptions } from "../token-budget/agents.mjs";
import { applicationText } from "./rules.mjs";
import { sanitizingStage } from "./stream.mjs";

/** Cordis plugin name. */
export const name = "littlewhale-output-sanitizer";

/** The live agents, and the preset registry that places each agent among the definition's. */
export const inject = ["agents", "agentPresets"];

/** The record type of this feature's entries in a session log. */
export const RECORD = "plugin:littlewhale/output-sanitizer";

/**
 * @param {import("@deepseek-ai/cordis").Context} ctx
 * @param {{ table: { options: { rules: import("./rules.mjs").UsableRule[] }, agents: Record<string, { rules: import("./rules.mjs").UsableRule[] }> } }} config
 */
export async function apply(ctx, config) {
  const { appendPluginRecord } = await importDsh("core/session/lib/index.js");
  const optionsOf = agentOptions(ctx, config.table);
  /** The turn and step each session is in, by session id. */
  const positions = new Map();

  ctx.on("session/event", (session, event) => {
    if (event?.type === "step/start") positions.set(String(session.id), { turn: event.data?.turn ?? null, step: event.data?.step ?? null });
  });
  ctx.on("session/disposed", (session) => positions.delete(String(session?.id)));

  ctx.on("llm/stream", (options, next) => {
    if (options?.purpose !== undefined || options?.sessionId === undefined) return next();
    const agent = ctx.agents.get(options.sessionId);
    const rules = agent ? (optionsOf(agent).rules ?? []) : [];
    if (!rules.length) return next();
    const id = String(options.sessionId);
    const record = (application) => {
      const rule = rules.find((item) => item.rule === application.rule);
      const where = positions.get(id) ?? { turn: null, step: null };
      try {
        appendPluginRecord(agent.session, RECORD, { kind: "applied", ...where, ...application, text: applicationText(application, rule) });
      } catch (error) {
        process.stderr.write(`littlewhale-output-sanitizer: could not record an application: ${error?.message ?? error}\n`);
      }
    };
    return (async function* () {
      const stage = sanitizingStage(rules, record);
      for await (const chunk of next()) yield* stage.push(chunk);
      yield* stage.end();
    })();
  });
}
