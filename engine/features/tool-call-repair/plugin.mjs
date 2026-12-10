// The tool-call-repair feature's Cordis plugin, at the root, mounted when broken arguments are reported or healed.
// A call whose arguments the gateway could not read (rules.mjs `UNPARSED_KEY`) is refused at `tools/pre-execute`
// with Kilo Code's invalid-arguments text and the parser's reason; a call whose arguments break its tool's schema
// (DeepSeek Harness's `ToolArgsError`) has its result rewritten at `tools/post-execute` to the same text. Both carry
// the code `INVALID_ARGS`, which the malformed-call-breaker feature counts.
import { invalidArgumentsText, parseProblem, UNPARSED_KEY } from "./rules.mjs";

/** Cordis plugin name. */
export const name = "littlewhale-tool-call-repair";

/** The tool registry, whose execution hooks this plugin joins. */
export const inject = ["tools"];

/** The error a refused unreadable call carries, so it counts as an invalid-argument failure. */
export const UNREADABLE_INFO = { name: "LittleWhaleArgumentsError", code: "INVALID_ARGS" };

/** The prefix DeepSeek Harness's `ToolArgsError` gives its message. */
const ARGS_PREFIX = "invalid arguments: ";

/**
 * @param {import("@deepseek-ai/cordis").Context} ctx
 */
export function apply(ctx) {
  ctx.on("tools/pre-execute", (exec, next) => {
    const args = exec.arguments;
    if (args === null || typeof args !== "object" || !Object.hasOwn(args, UNPARSED_KEY)) return next();
    const raw = String(args[UNPARSED_KEY]);
    return { kind: "deny", reason: invalidArgumentsText(exec.name, parseProblem(raw)), info: UNREADABLE_INFO };
  });

  ctx.on("tools/post-execute", async (exec, result, next) => {
    const decision = await next();
    const error = result?.error;
    if (!result?.isError || error?.info?.name !== "ToolArgsError" || decision.kind !== "accept") return decision;
    const message = String(error.message ?? "");
    const detail = message.startsWith(ARGS_PREFIX) ? message.slice(ARGS_PREFIX.length) : message;
    return { kind: "block", feedback: [{ type: "text", text: invalidArgumentsText(exec.name, detail) }], info: error.info, ...(decision.additionalContexts ? { additionalContexts: decision.additionalContexts } : {}) };
  });
}
