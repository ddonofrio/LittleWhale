// The tool-guidance feature's Cordis plugin, mounted in each agent's preset. It registers one system-prompt
// section whose text is computed at each assembly from the tools the agent is offered there, and, unless the mode
// keeps them, empties DeepSeek Harness's own tool sections in the `system-prompt/assemble` waterfall. The
// compaction nudge follows the session's compaction records and needs the conversation archive (`littlewhaleArchive`); the grounding nudge names the documents the
// `littlewhaleAttachments` service lists for the session, when a feature provides one. The texts are rules.mjs.
import { isDshToolSection, registerSection } from "../system-prompt-assembly/sections.mjs";
import { compactionNudge, groundingNudge, isCompact, littlewhaleGuidance, unslothNudge } from "./rules.mjs";

/** Cordis plugin name. */
export const name = "littlewhale-tool-guidance";

/** DeepSeek Harness's prompt registry. */
export const inject = ["systemPrompt"];

/** The record the compaction-strategy feature writes for each compaction. */
const COMPACTION_RECORD = "plugin:littlewhale/compaction-strategy";

/**
 * The service a feature that attaches documents provides: the names of a session's documents, newest first.
 * @typedef {{ names(session: object): string[] }} AttachmentsService
 */

/**
 * @param {import("@deepseek-ai/cordis").Context} ctx  the agent preset's context
 * @param {{ mode: string, withheld: string[], compactBelowB: number, grounding: boolean, compaction: boolean }} config  withheld:
 *   library tools the agent is not given, though a plugin of its preset may register one
 */
export function apply(ctx, config) {
  const withheld = new Set(config.withheld);
  /** Per session id: whether a compaction changed the context, and whether the last was a checkpoint reset. */
  const compactions = new Map();
  ctx.on("session/event", (session, event) => {
    if (event?.type !== COMPACTION_RECORD || !event.data?.changed) return;
    compactions.set(String(session.id), { compacted: true, checkpoint: event.data.strategy === "checkpoint" });
  });

  registerSection(ctx, "toolGuidance", (context) => {
    const names = new Set([...(context.toolSet?.view?.(context.agent)?.keys?.() ?? [])].filter((tool) => !withheld.has(tool)));
    const compact = isCompact(context.modelSelection?.model ?? context.agent?.model?.current?.()?.model ?? "", config.compactBelowB);
    const parts = [];
    if (config.mode === "littlewhale") parts.push(littlewhaleGuidance({ names, compact }));
    if (config.mode === "unsloth-nudge") parts.push(unslothNudge({ names, compact }));
    if (config.compaction) {
      // The conversation archive's scope of knowledge_search, when that feature is mounted and searchable for the agent.
      const searchable = Boolean(context.agent && ctx.get("littlewhaleArchive")?.searchable?.(context.agent));
      parts.push(compactionNudge(names, compactions.get(String(context.session?.id)) ?? { compacted: false, checkpoint: false }, searchable));
    }
    if (config.grounding) {
      /** @type {AttachmentsService | undefined} */
      const attachments = ctx.get("littlewhaleAttachments");
      parts.push(groundingNudge(names, attachments?.names(context.session) ?? []));
    }
    return parts.filter(Boolean).join(config.mode === "littlewhale" ? "\n" : " ");
  });

  if (config.mode === "deepseek-sections") return;
  ctx.on("system-prompt/assemble", async (assembly, context, next) => {
    // Known by their orders, so before the others: system-prompt-assembly gives every section the order of its slot.
    const theirs = new Set(assembly.sections.filter(isDshToolSection).map((section) => section.name));
    const out = await next();
    for (const section of out.sections) if (theirs.has(section.name)) section.text = "";
    return out;
  });
}
