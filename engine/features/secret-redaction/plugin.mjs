// The secret-redaction feature's Cordis plugin, at the root of a node. On `tools/post-execute` it masks, in each tool
// result's text, what the configured patterns match (rule.mjs), so the model, the session log, and the features
// that run after it (the tool-result-limits feature, which cuts a result and saves it whole) see `[redacted]` in its
// place. It joins the hook without `prepend`, so it runs inside the features that wrap a result, after the tool and
// before them. The provider keys themselves are masked by the gateway transform (gateway.mjs), on the host.
import { compilePatterns, redact } from "./rule.mjs";

/** Cordis plugin name. */
export const name = "littlewhale-secret-redaction";

/** The tool pipeline, whose post-execute hook this plugin joins. */
export const inject = ["tools"];

/**
 * @param {import("@deepseek-ai/cordis").Context} ctx
 * @param {{ patterns: string[] }} config
 */
export function apply(ctx, config) {
  const { regexes } = compilePatterns(config.patterns ?? []);
  if (!regexes.length) return;
  ctx.on("tools/post-execute", async (exec, result, next) => {
    const decision = await next();
    const content = decision?.content ?? result?.content;
    if (!Array.isArray(content)) return decision;
    let count = 0;
    const masked = content.map((block) => {
      if (block?.type !== "text" || typeof block.text !== "string") return block;
      const out = redact(block.text, { regexes });
      count += out.count;
      return out.count ? { ...block, text: out.text } : block;
    });
    if (!count) return decision;
    return { ...(decision ?? {}), kind: decision?.kind === "block" ? "block" : "accept", content: masked };
  });
}
