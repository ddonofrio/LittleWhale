// The tool-call-timeout feature's Cordis plugin, at the root: around every tool call (`tools/execute`) it arms a
// timer of the smaller of the harness's limit and the tool's own `timeoutMs` (rule.mjs `callClock`) on the call's
// signal, and when that timer, not the caller, stopped the call, replaces the result with the `TOOL_TIMEOUT` error.
// It follows DeepSeek Harness's timeout-policy (MIT) and uses its timeout reason, so a caller's cancel during the
// call stays an ordinary abort. It provides `littlewhaleToolTimeout`, through which a call that waits for its turn
// in a queue says when it waits and when its own work starts.
import { importDsh } from "../../runtime/dsh.mjs";
import { budgetMs, callClock, timeoutResult, TOOL_TIMEOUT } from "./rule.mjs";

/** Cordis plugin name. */
export const name = "littlewhale-tool-call-timeout";

/** The tool registry, whose execute hook this plugin joins and whose definitions it reads. */
export const inject = ["tools"];

/**
 * @param {import("@deepseek-ai/cordis").Context} ctx
 * @param {{ toolTimeout: number | null }} config  seconds; null for no limit
 */
export async function apply(ctx, config) {
  const { TimeoutReason, timeoutOf } = await importDsh("util/timeout/lib/index.js");
  /** The clock of each call in progress, by its execution (the object the tool's body also receives). */
  const clocks = new WeakMap();
  ctx.on("tools/execute", async (exec, next) => {
    const timeoutMs = budgetMs(config.toolTimeout, ctx.tools.get(exec.name, exec.agent)?.timeoutMs);
    if (timeoutMs === null) return next();
    const clock = callClock({ upstream: exec.signal, timeoutMs, reason: () => new TimeoutReason(TOOL_TIMEOUT, timeoutMs) });
    const upstream = exec.signal;
    exec.signal = clock.signal;
    clocks.set(exec, clock);
    try {
      const result = await next();
      // Only this plugin's own timer counts; a caller's cancel, or another deadline that fired first, stays as it is.
      return timeoutOf(clock.signal, TOOL_TIMEOUT) !== undefined ? timeoutResult(timeoutMs) : result;
    } finally {
      exec.signal = upstream;
      clock.dispose();
      clocks.delete(exec);
    }
  });
  ctx.provide("littlewhaleToolTimeout", {
    /**
     * The call waits for its turn (a place in a queue) and does none of its work yet: its time limit stops counting.
     * No-op for a call with no limit, or without this feature.
     * @param {object} exec  the call's execution, as the tool's body receives it
     */
    waitsForTurn: (exec) => clocks.get(exec)?.hold(),
    /**
     * The call got its turn and its work starts now: its whole limit counts from now. Only a call that said it waits
     * for its turn calls this, once, when the wait ends; it is not a way to get more time.
     * @param {object} exec  the call's execution, as the tool's body receives it
     */
    workStarts: (exec) => clocks.get(exec)?.restart(),
  });
}
