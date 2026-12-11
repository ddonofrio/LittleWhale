// The tool-call-timeout feature's Cordis plugin, at the root: around every tool call (`tools/execute`) it arms a
// deadline of the smaller of the harness's limit and the tool's own `timeoutMs` (rule.mjs) on the call's signal,
// and when that deadline, not the caller, stopped the call, replaces the result with the `TOOL_TIMEOUT` error. It
// follows DeepSeek Harness's timeout-policy (MIT) and uses its deadline helper, so a caller's cancel during the call
// stays an ordinary abort.
import { importDsh } from "../../runtime/dsh.mjs";
import { budgetMs, timeoutResult, TOOL_TIMEOUT } from "./rule.mjs";

/** Cordis plugin name. */
export const name = "littlewhale-tool-call-timeout";

/** The tool registry, whose execute hook this plugin joins and whose definitions it reads. */
export const inject = ["tools"];

/**
 * @param {import("@deepseek-ai/cordis").Context} ctx
 * @param {{ toolTimeout: number | null }} config  seconds; null for no limit
 */
export async function apply(ctx, config) {
  const { deadline, timeoutOf } = await importDsh("util/timeout/lib/index.js");
  ctx.on("tools/execute", async (exec, next) => {
    const timeoutMs = budgetMs(config.toolTimeout, ctx.tools.get(exec.name, exec.agent)?.timeoutMs);
    if (timeoutMs === null) return next();
    const limit = deadline(exec.signal, timeoutMs, TOOL_TIMEOUT);
    const upstream = exec.signal;
    exec.signal = limit.signal;
    try {
      const result = await next();
      // Only this plugin's own timer counts; a caller's cancel, or another deadline that fired first, stays as it is.
      return timeoutOf(limit.signal, TOOL_TIMEOUT) !== undefined ? timeoutResult(timeoutMs) : result;
    } finally {
      exec.signal = upstream;
      limit[Symbol.dispose]();
    }
  });
}
