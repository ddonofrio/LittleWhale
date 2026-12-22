// The tool-call-timeout feature's Cordis plugin, at the root: around every tool call (`tools/execute`) it arms a
// timer of the smaller of the harness's limit and the tool's own `timeoutMs` (rule.mjs `callClock`) on the call's
// signal, and when that timer, not the caller, stopped the call, replaces the result with the `TOOL_TIMEOUT` error.
// It follows DeepSeek Harness's timeout-policy (MIT) and uses its timeout reason, so a caller's cancel during the
// call stays an ordinary abort. It provides `littlewhaleToolTimeout`, through which a call that lasts as long
// as another agent's work, such as a subagent launch, says that no limit applies to it. While a call waits for a model
// it asked on the side whose provider is away (runtime/side-request.mjs), its clock stands still.
import { importDsh } from "../../runtime/dsh.mjs";
import { SIDE_WAIT } from "../../runtime/side-request.mjs";
import { budgetMs, callClock, timeoutResult, TOOL_TIMEOUT } from "./rule.mjs";

/** Cordis plugin name. */
export const name = "littlewhale-tool-call-timeout";

/** The tool registry, whose execute hook this plugin joins and whose definitions it reads. */
export const inject = ["tools"];

/**
 * @param {import("@deepseek-ai/cordis").Context} ctx
 * @param {{ toolTimeout: number | null, unlimited: string[] }} config  seconds, null for no limit; the tools without one
 */
export async function apply(ctx, config) {
  const { TimeoutReason, timeoutOf } = await importDsh("util/timeout/lib/index.js");
  /** The clock of each call in progress, by its execution (the object the tool's body also receives). */
  const clocks = new Map();
  ctx.on(SIDE_WAIT, ({ signal, waiting }) => {
    // While a tool's body runs, its execution holds the signal it runs with, which the tool registry made from this
    // plugin's and the caller's: that signal, not the clock's own, is what the body asks a model with.
    const clock = [...clocks].find(([exec]) => exec.signal === signal)?.[1];
    if (waiting) clock?.hold();
    else clock?.release();
  });
  ctx.on("tools/execute", async (exec, next) => {
    if (config.unlimited.includes(exec.name)) return next();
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
     * The call lasts as long as another agent's work, which has no time limit: neither has the call, from now on.
     * No-op for a call with no limit.
     * @param {object} exec  the call's execution, as the tool's body receives it
     */
    delegates: (exec) => clocks.get(exec)?.lift(),
  });
}
