// The environment feature's Cordis plugin: it decides, before each tool call, whether the call reaches outside the
// environment's folder and what to do then (rule.mjs), from what the call's tool declares about its arguments. It
// runs first among the pre-execute rules (`prepend`), so a call refused here is never asked about or allowed by the
// permission rules. A refusal is the tool's result, a sentence the model reads; an `ask` goes to DeepSeek Harness's
// approval channel, which the approval-flow feature or the host answers. An approval saved for the call's folder
// (`external_directory`, as Kilo Code names it) lets the call through without asking.
import { realpathSync, statSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { decide, EXTERNAL_DIRECTORY, folderPattern } from "./rule.mjs";

/** Cordis plugin name. */
export const name = "littlewhale-environment";

/** The tool registry, whose pre-execute hook this plugin joins. */
export const inject = ["tools"];

/**
 * A path with its links resolved: the deepest part that exists is resolved, and the rest is joined to it as written.
 * @param {string} path  absolute
 * @returns {string}
 */
export function resolveLinks(path) {
  const rest = [];
  let current = path;
  while (true) {
    try {
      return join(realpathSync(current), ...rest.reverse());
    } catch {
      const parent = dirname(current);
      if (parent === current) return path;
      rest.push(basename(current));
      current = parent;
    }
  }
}

/** Whether a path is a folder that exists. */
function isFolder(path) {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

/**
 * @param {import("@deepseek-ai/cordis").Context} ctx
 * @param {{ folder: string, outside: string, tools: Record<string, { paths: unknown[], urls: string[], readOnly: boolean }> }} config
 */
export function apply(ctx, config) {
  const tools = config.tools ?? {};
  ctx.on(
    "tools/pre-execute",
    async (exec, next) => {
      const decision = decide({ tool: exec.name, args: exec.arguments ?? {}, declaration: tools[exec.name], folder: config.folder, outside: config.outside, real: resolveLinks });
      if (decision.kind === "allow") return next();
      if (decision.kind === "deny") return { kind: "deny", reason: decision.reason };
      // The other rules decide first: a call they refuse is refused, not asked about.
      const inner = await next();
      if (inner.kind === "deny" || inner.kind === "cancel") return inner;
      // Looked up when needed, not injected: the rule runs whether or not the approval-flow feature is mounted.
      const approvals = ctx.get("littlewhaleApprovals");
      const pattern = folderPattern(decision.path, isFolder(decision.path));
      if (exec.agent && approvals?.allows(exec.agent, EXTERNAL_DIRECTORY, [pattern])) return inner;
      approvals?.describe(exec.callId, { permission: EXTERNAL_DIRECTORY, patterns: [pattern], always: [pattern] });
      return { kind: "ask", reason: decision.reason, displayReason: { en: decision.reason } };
    },
    { prepend: true },
  );
}
