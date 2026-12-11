// The malformed-call-breaker feature's Cordis plugin, at the root, so it sees every agent. It follows each agent's
// tool results (`tools/result`) and counts invalid-argument failures in a row within a turn, across its steps (rule.mjs);
// when the count reaches the limit, the next step does not start: `agent/pre-step` throws an error naming the tool
// (an `LlmError`, whose code the turn's end keeps), which ends the turn. The count starts over with each turn.
import { importDsh } from "../../runtime/dsh.mjs";
import { BREAKER_CODE, breakerText, nextRun, trips } from "./rule.mjs";

/** Cordis plugin name. */
export const name = "littlewhale-malformed-call-breaker";

/**
 * @param {import("@deepseek-ai/cordis").Context} ctx
 * @param {{ malformedCallLimit: number | null }} config
 */
export async function apply(ctx, config) {
  const { LlmError } = await importDsh("llm/llm/lib/index.js");
  const limit = config.malformedCallLimit ?? null;
  /** Per session: the turn and the run of invalid-argument failures in it. */
  const sessions = new Map();

  ctx.on("agent/pre-step", (payload, next) => {
    const id = String(payload.agent.session.id);
    let state = sessions.get(id);
    if (!state || state.turn !== payload.turn) sessions.set(id, (state = { turn: payload.turn, run: { count: 0, tool: null } }));
    if (trips(state.run.count, limit)) {
      const tool = state.run.tool;
      state.run = { count: 0, tool: null };
      throw LlmError.fromFailure({ message: breakerText(tool, limit), code: BREAKER_CODE });
    }
    return next();
  });

  ctx.on("tools/result", (exec, result) => {
    if (exec.parent !== undefined || !exec.agent) return;
    const state = sessions.get(String(exec.agent.session.id));
    if (state) state.run = nextRun(state.run, { tool: exec.name, result });
  });

  ctx.on("session/disposed", (session) => sessions.delete(String(session?.id)));
}
